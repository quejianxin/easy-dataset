import { Alert, Grid, TextField } from '@mui/material';
import { useTranslation } from 'react-i18next';
import { CC_SWITCH_ID, isOpenCodeGoEndpoint, supportsCustomRequestOptions } from '@/lib/util/modelConnection.mjs';

export default function ModelRequestOptions({ model, onChange }) {
  const { t } = useTranslation();
  if (!supportsCustomRequestOptions(model)) return null;

  return (
    <>
      {isOpenCodeGoEndpoint(model.endpoint) && (
        <Grid item xs={12}>
          <Alert severity="info">{t('models.openCodeGoTip')}</Alert>
        </Grid>
      )}
      {model.providerId === CC_SWITCH_ID && (
        <Grid item xs={12}>
          <Alert severity="info">{t('models.ccSwitchTip')}</Alert>
        </Grid>
      )}
      <Grid item xs={12} sm={6}>
        <TextField
          fullWidth
          multiline
          minRows={2}
          maxRows={8}
          label={t('models.customHeaders')}
          name="customHeaders"
          value={model.customHeaders ?? ''}
          onChange={onChange}
          placeholder={'{"X-Client-Name":"easy-dataset"}'}
          helperText={t('models.customHeadersTip')}
        />
      </Grid>
      <Grid item xs={12} sm={6}>
        <TextField
          fullWidth
          multiline
          minRows={2}
          maxRows={8}
          label={t('models.extraBody')}
          name="extraBody"
          value={model.extraBody ?? ''}
          onChange={onChange}
          placeholder={'{"frequency_penalty":0}'}
          helperText={t('models.extraBodyTip')}
        />
      </Grid>
    </>
  );
}
