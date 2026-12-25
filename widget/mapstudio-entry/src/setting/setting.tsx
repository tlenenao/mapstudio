import {
  AllDataSourceTypes,
  hooks,
  type IMFieldSchema,
  Immutable,
  React,
  type UseDataSource,
} from 'jimu-core';
import type { AllWidgetSettingProps } from 'jimu-for-builder';
import { Switch, TextInput } from 'jimu-ui';
import { DataSourceSelector, FieldSelector } from 'jimu-ui/advanced/data-source-selector';
import { SettingRow, SettingSection } from 'jimu-ui/advanced/setting-components';
import type { IMConfig } from '../config';
import { addressProblem, isLevel } from '../runtime/entry-url';
import messages from './translations/default';

const types = Immutable([AllDataSourceTypes.FeatureLayer]);

export default function Setting({
  config,
  id,
  onSettingChange,
  useDataSources,
}: AllWidgetSettingProps<IMConfig>) {
  const translate = hooks.useTranslation(messages);
  const problem = addressProblem(config.address);
  const used = useDataSources?.[0];
  const set = (key: 'address' | 'level' | 'label') => (value: string) =>
    onSettingChange({ id, config: config.set(key, value.trim()) });
  const chooseField = (fields: IMFieldSchema[]) =>
    onSettingChange({
      id,
      useDataSources: [{ ...used.asMutable({ deep: true }), fields: fields.map(({ jimuName }) => jimuName) }],
    });

  return (
    <div className="jimu-widget-setting">
      <SettingSection title={translate('mapstudio')}>
        <SettingRow flow="wrap" label={translate('address')}>
          <TextInput
            className="w-100"
            aria-label={translate('address')}
            placeholder="https://mapstudio.example"
            defaultValue={config.address}
            onAcceptValue={set('address')}
          />
          {problem && <p role="status">{translate(problem)}</p>}
        </SettingRow>
        <SettingRow flow="wrap" label={translate('label')}>
          <TextInput
            className="w-100"
            aria-label={translate('label')}
            placeholder={translate('labelDefault')}
            defaultValue={config.label}
            onAcceptValue={set('label')}
          />
        </SettingRow>
      </SettingSection>
      <SettingSection title={translate('data')}>
        <SettingRow>
          {/* No view: that of the selected records is a filter that the address cannot say. */}
          <DataSourceSelector
            widgetId={id}
            types={types}
            useDataSources={useDataSources}
            mustUseDataSource
            disableDataView
            isMultiple={false}
            closeDataSourceListOnChange
            onChange={(chosen: UseDataSource[]) => onSettingChange({ id, useDataSources: chosen })}
          />
        </SettingRow>
        {used && (
          <SettingRow flow="wrap" label={translate('codeField')}>
            <FieldSelector
              aria-label={translate('codeField')}
              useDataSources={useDataSources}
              selectedFields={used.fields ?? Immutable([])}
              isDataSourceDropDownHidden
              useDropdown
              onChange={chooseField}
            />
          </SettingRow>
        )}
        {used && (
          <SettingRow flow="wrap" label={translate('level')}>
            <TextInput
              className="w-100"
              aria-label={translate('level')}
              defaultValue={config.level}
              onAcceptValue={set('level')}
            />
            {config.level !== '' && !isLevel(config.level) && <p role="status">{translate('levelWrong')}</p>}
          </SettingRow>
        )}
        {used && (
          <SettingRow label={translate('withFilter')}>
            <Switch
              aria-label={translate('withFilter')}
              checked={config.withFilter === true}
              onChange={(_, checked) => onSettingChange({ id, config: config.set('withFilter', checked) })}
            />
          </SettingRow>
        )}
        {used && config.withFilter && <p role="status">{translate('withFilterWarning')}</p>}
      </SettingSection>
    </div>
  );
}
