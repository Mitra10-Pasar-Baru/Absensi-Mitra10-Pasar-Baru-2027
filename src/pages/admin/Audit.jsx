import { useState } from 'preact/hooks';
import { supabase, select } from '../../lib/supabase.js';
import { fmtDateTime } from '../../lib/fmt.js';
import { Bar, Card, Spinner, ErrorBox, Empty, useData, Row, Page } from '../../components/ui.jsx';

const show = (d) => d ? Object.entries(d).map(([k, v]) => `${k}: ${v === null ? '–' : v}`).join(' · ') : '';

export default function Audit() {
  const [limit, setLimit] = useState(100);
  const [list, err, reload] = useData(['audit', limit], () => select(supabase.from('audit_log').select('*').order('id', { ascending: false }).limit(limit)));
  return (
    <>
      <Bar title="Audit log" backTo="/menu" />
      <Page>
        <ErrorBox error={err} onRetry={reload} />
        {!list ? <Spinner /> : list.length ? (
          <Card>
            {list.map((a) => (
              <Row right={<span class="text-xs text-base-content/50">{fmtDateTime(a.at)}</span>}>
                <div><b>{a.actor}</b> · {a.action}</div><div class="text-xs text-base-content/50">{show(a.detail)}</div>
              </Row>
            ))}
            {list.length >= limit && <button class="btn btn-soft btn-sm mt-2" onClick={() => setLimit(limit + 200)}>Muat lebih banyak</button>}
          </Card>
        ) : <Empty>Belum ada catatan.</Empty>}
      </Page>
    </>
  );
}
