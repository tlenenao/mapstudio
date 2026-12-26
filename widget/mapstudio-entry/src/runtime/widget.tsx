import {
  type AllWidgetProps,
  type ArcGISQueriableDataSource,
  DataSourceComponent,
  DataSourceManager,
  hooks,
  React,
} from 'jimu-core';
import { Button } from 'jimu-ui';
import type { IMConfig } from '../config';
import { addressProblem, type EntrySource, entryOf, entryUrl } from './entry-url';
import messages from './translations/default';

export default function Widget({ config, id, useDataSources }: AllWidgetProps<IMConfig>) {
  const translate = hooks.useTranslation(messages);
  const used = useDataSources?.[0];

  // Read when the button is pressed: neither the selection nor the filter has to be followed.
  const sourceOf = (): EntrySource | null => {
    if (!used) return null;
    const source = DataSourceManager.getInstance().getDataSource(
      used.dataSourceId,
    ) as ArcGISQueriableDataSource;
    const field = used.fields?.[0];
    return {
      url: source?.url,
      query: source?.getCurrentQueryParams?.(),
      codes: field ? (source?.getSelectedRecords() ?? []).map((record) => record.getFieldValue(field)) : [],
    };
  };
  const open = () => {
    window.open(entryUrl(config.address, entryOf(config, sourceOf())), '_blank', 'noopener');
  };

  return (
    <div className="jimu-widget">
      {/* Without a query: it creates the source, and loads nothing. */}
      {used && <DataSourceComponent useDataSource={used} widgetId={id} />}
      <Button
        type="primary"
        className="w-100 h-100"
        disabled={addressProblem(config.address) !== null}
        onClick={open}
      >
        {config.label || translate('create')}
      </Button>
    </div>
  );
}
