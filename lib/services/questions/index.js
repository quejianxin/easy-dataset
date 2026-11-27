import LLMClient from '@/lib/llm/core/index';
import { getQuestionPrompt } from '@/lib/llm/prompts/question';
import { getAddLabelPrompt } from '@/lib/llm/prompts/addLabel';
import { extractJsonFromLLMOutput } from '@/lib/llm/common/util';
import { getTaskConfig, getProject } from '@/lib/db/projects';
import { getTags } from '@/lib/db/tags';
import { getChunkById } from '@/lib/db/chunks';
import { saveQuestions, saveQuestionsWithGaPair } from '@/lib/db/questions';
import { getActiveGaPairsByFileId } from '@/lib/db/ga-pairs';
import { processInParallel } from '@/lib/util/async';
import logger from '@/lib/util/logger';

/**
 * 随机移除问题中的问号
 * @param {Array} questions 问题列表
 * @param {Number} probability 移除概率(0-100)
 * @returns {Array} 处理后的问题列表
 */
function randomRemoveQuestionMark(questions, questionMaskRemovingProbability) {
  for (let i = 0; i < questions.length; i++) {
    // 去除问题结尾的空格
    let question = questions[i].trimEnd();

    if (Math.random() * 100 < questionMaskRemovingProbability && (question.endsWith('?') || question.endsWith('？'))) {
      question = question.slice(0, -1);
    }
    questions[i] = question;
  }
  return questions;
}

/**
 * 无标签项目直接构造待保存的问题数据，跳过标签补全的额外 LLM 调用
 * @param {Array} questions 问题列表（字符串或对象）
 * @returns {Array} 含 question 与 label 字段的问题对象
 */
function buildQuestionsWithoutLabels(questions) {
  return (questions || []).map(item => ({
    question: typeof item === 'string' ? item : item.question,
    label: ''
  }));
}

/**
 * 为指定文本块生成问题
 * @param {String} projectId 项目ID
 * @param {String} chunkId 文本块ID
 * @param {Object} options 选项
 * @param {String} options.model 模型名称
 * @param {String} options.language 语言(中文/en)
 * @param {Number} options.number 问题数量(可选)
 * @returns {Promise<Object>} 生成结果
 */
export async function generateQuestionsForChunk(projectId, chunkId, options) {
  try {
    const { model, language = '中文', number } = options;

    if (!model) {
      throw new Error('模型名称不能为空');
    }

    // 并行获取文本块内容和项目配置
    const [chunk, taskConfig, project] = await Promise.all([
      getChunkById(chunkId),
      getTaskConfig(projectId),
      getProject(projectId)
    ]);

    if (!chunk) {
      throw new Error('文本块不存在');
    }

    // 获取项目配置信息
    const { questionGenerationLength, questionMaskRemovingProbability = 60 } = taskConfig;
    const { globalPrompt, questionPrompt } = project;
    // 创建LLM客户端
    const llmClient = new LLMClient(model);
    // 生成问题的数量，如果未指定，则根据文本长度自动计算
    const questionNumber = number || Math.floor(chunk.content.length / questionGenerationLength);

    // 生成问题提示词
    const prompt = await getQuestionPrompt(
      language,
      {
        text: chunk.content,
        number: questionNumber
      },
      projectId
    );
    const response = await llmClient.getResponse(prompt);

    // 从LLM输出中提取JSON格式的问题列表
    const originalQuestions = extractJsonFromLLMOutput(response);
    if (!originalQuestions || !Array.isArray(originalQuestions)) {
      throw new Error('生成问题失败');
    }

    const questions = randomRemoveQuestionMark(originalQuestions, questionMaskRemovingProbability);

    // 有标签时才调用标签补全，无标签直接构造问题数据，省去一次 LLM 调用
    const tags = extractLabels(await getTags(projectId));
    let labelQuestions;
    if (tags.length === 0) {
      labelQuestions = buildQuestionsWithoutLabels(questions);
    } else {
      const labelPrompt = await getAddLabelPrompt(
        language,
        {
          label: JSON.stringify(tags),
          question: JSON.stringify(questions)
        },
        projectId
      );

      const labelResponse = await llmClient.getResponse(labelPrompt);
      labelQuestions = extractJsonFromLLMOutput(labelResponse);
    }

    if (!labelQuestions || !Array.isArray(labelQuestions)) {
      throw new Error('生成问题失败');
    }

    // 保存问题到数据库
    await saveQuestions(projectId, labelQuestions, chunkId);

    // 返回生成的问题
    return {
      chunkId,
      labelQuestions,
      total: labelQuestions.length
    };
  } catch (error) {
    logger.error('生成问题时出错:', error);
    throw error;
  }
}

function extractLabels(data) {
  if (!Array.isArray(data)) {
    return [];
  }

  return data.map(item => {
    const result = {
      label: item.label
    };

    if (Array.isArray(item.child) && item.child.length > 0) {
      result.child = extractLabels(item.child);
    }

    return result;
  });
}

/**
 * 为指定文本块生成问题（支持GA增强）
 * @param {String} projectId 项目ID
 * @param {String} chunkId 文本块ID
 * @param {Object} options 选项
 * @param {String} options.model 模型名称
 * @param {String} options.language 语言(中文/en)
 * @param {Number} options.number 问题数量(可选)
 * @param {Boolean} options.enableGaExpansion 是否启用GA扩展生成
 * @returns {Promise<Object>} 生成结果
 */
export async function generateQuestionsForChunkWithGA(projectId, chunkId, options) {
  try {
    const { model, language = '中文', number } = options;

    if (!model) {
      throw new Error('模型名称不能为空');
    }

    // 并行获取文本块内容和项目配置
    const [chunk, taskConfig] = await Promise.all([getChunkById(chunkId), getTaskConfig(projectId)]);

    if (!chunk) {
      throw new Error('文本块不存在');
    }

    // 获取项目配置信息
    const { questionGenerationLength, questionMaskRemovingProbability = 60 } = taskConfig;

    // 检查是否有可用的GA pairs并且启用GA扩展
    let activeGaPairs = [];
    let useGaExpansion = false;

    if (chunk.fileId) {
      try {
        activeGaPairs = await getActiveGaPairsByFileId(chunk.fileId);
        useGaExpansion = activeGaPairs.length > 0;
        logger.info(`检查到 ${activeGaPairs.length} 个激活的GA pairs，${useGaExpansion ? '启用' : '不启用'}GA扩展生成`);
      } catch (error) {
        logger.warn(`获取GA pairs失败，使用标准生成: ${error.message}`);
        useGaExpansion = false;
      }
    }

    // 创建LLM客户端
    const llmClient = new LLMClient(model);

    // 计算基础问题数量
    const baseQuestionNumber = number || Math.floor(chunk.content.length / questionGenerationLength);

    let allGeneratedQuestions = [];
    let totalExpectedQuestions = baseQuestionNumber;
    // 标签在任务期间不变，只查询一次；为空时跳过标签补全的额外 LLM 调用
    const tags = extractLabels(await getTags(projectId));

    if (useGaExpansion) {
      // GA扩展模式：为每个GA pair生成基础数量的问题
      totalExpectedQuestions = baseQuestionNumber * activeGaPairs.length;
      logger.info(
        `GA扩展模式：将生成${baseQuestionNumber} 基础问题 × ${activeGaPairs.length} GA pairs = ${totalExpectedQuestions}个总问题`
      );

      // 每个 GA pair 的生成相互独立：内层小并发执行，避免逐对串行等待
      // 外层已有文本块级并发，内层限制为 2，防止请求数成倍放大
      const generateForGaPair = async gaPair => {
        const activeGaPair = {
          genre: `${gaPair.genreTitle}: ${gaPair.genreDesc}`,
          audience: `${gaPair.audienceTitle}: ${gaPair.audienceDesc}`,
          active: gaPair.isActive
        };

        // 生成问题提示词
        const prompt = await getQuestionPrompt(
          language,
          {
            text: chunk.content,
            number: baseQuestionNumber,
            activeGaPair: activeGaPair
          },
          projectId
        );

        const response = await llmClient.getResponse(prompt);
        const originalQuestions = extractJsonFromLLMOutput(response);

        if (!originalQuestions || !Array.isArray(originalQuestions)) {
          logger.warn(`GA pair ${gaPair.genreTitle}+${gaPair.audienceTitle} 生成问题失败，跳过`);
          return;
        }

        const questions = randomRemoveQuestionMark(originalQuestions, questionMaskRemovingProbability);

        // 有标签时才调用标签补全，无标签直接构造问题数据，省去一次 LLM 调用
        let labelQuestions;
        if (tags.length === 0) {
          labelQuestions = buildQuestionsWithoutLabels(questions);
        } else {
          const labelPrompt = await getAddLabelPrompt(
            language,
            {
              label: JSON.stringify(tags),
              question: JSON.stringify(questions)
            },
            projectId
          );
          const labelResponse = await llmClient.getResponse(labelPrompt);
          labelQuestions = extractJsonFromLLMOutput(labelResponse);
        }

        if (!labelQuestions || !Array.isArray(labelQuestions)) {
          logger.warn(`GA pair ${gaPair.genreTitle}+${gaPair.audienceTitle} 标签补全失败，跳过`);
          return;
        }

        // 保存问题到数据库（关联GA pair）
        await saveQuestionsWithGaPair(projectId, labelQuestions, chunkId, gaPair.id);

        allGeneratedQuestions.push(
          ...labelQuestions.map(q => ({
            ...q,
            gaPairId: gaPair.id,
            gaPairInfo: `${gaPair.genreTitle}+${gaPair.audienceTitle}`
          }))
        );

        logger.info(`GA pair ${gaPair.genreTitle}+${gaPair.audienceTitle} 生成了 ${labelQuestions.length} 个问题`);
      };

      await processInParallel(activeGaPairs, generateForGaPair, Math.min(activeGaPairs.length, 2));
    } else {
      // 标准模式：使用原有逻辑
      logger.info(`标准模式：生成 ${baseQuestionNumber} 个问题`);

      const prompt = await getQuestionPrompt(
        language,
        {
          text: chunk.content,
          number: baseQuestionNumber
        },
        projectId
      );

      const response = await llmClient.getResponse(prompt);
      const originalQuestions = extractJsonFromLLMOutput(response);

      if (!originalQuestions || !Array.isArray(originalQuestions)) {
        throw new Error('生成问题失败');
      }

      const questions = randomRemoveQuestionMark(originalQuestions, questionMaskRemovingProbability);

      // 有标签时才调用标签补全，无标签直接构造问题数据，省去一次 LLM 调用
      let labelQuestions;
      if (tags.length === 0) {
        labelQuestions = buildQuestionsWithoutLabels(questions);
      } else {
        const labelPrompt = await getAddLabelPrompt(
          language,
          {
            label: JSON.stringify(tags),
            question: JSON.stringify(questions)
          },
          projectId
        );
        const labelResponse = await llmClient.getResponse(labelPrompt);
        labelQuestions = extractJsonFromLLMOutput(labelResponse);
      }

      if (!labelQuestions || !Array.isArray(labelQuestions)) {
        throw new Error('生成问题失败');
      }

      // 保存问题到数据库（不关联GA pair）
      await saveQuestions(projectId, labelQuestions, chunkId);

      allGeneratedQuestions = labelQuestions;
    }

    // 返回生成的问题
    return {
      chunkId,
      questions: allGeneratedQuestions,
      total: allGeneratedQuestions.length,
      expectedTotal: totalExpectedQuestions,
      gaExpansionUsed: useGaExpansion,
      gaPairsCount: activeGaPairs.length
    };
  } catch (error) {
    logger.error('GA增强问题生成时出错:', error);
    throw error;
  }
}

export default {
  generateQuestionsForChunk,
  generateQuestionsForChunkWithGA
};
