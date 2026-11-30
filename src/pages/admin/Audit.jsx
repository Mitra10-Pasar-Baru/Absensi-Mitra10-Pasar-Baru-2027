import { useState } from 'preact/hooks';
import { supabase, select } from '../../lib/supabase.js';
import { fmtDateTime } from '../../lib/fmt.js';
import { Bar, Card, Spinner, ErrorBox, Empty, useLoad } from '../../components/ui.jsx';

const show = (d) => d ? Object.entries(d).map(([k, v]) => `${k}: ${v === null ? '–' : v}`).join(' · ') : '';

export default function Audit() {
  const [limit, setLimit] = useState(100);
  const [list, err, reload] = useLoad(() => select(supabase.from('audit_log').select('*').order('id', { ascending: false }).limit(limit)), [limit]);
  return (
    <>
      <Bar title="Audit log" backTo="/menu" />
      <div class="pad">
        <ErrorBox error={err} onRetry={reload} />
        {!list ? <Spinner /> : list.length ? (
          <Card>
            <div class="list">
              {list.map((a) => (
                <div class="item">
                  <span><b>{a.actor}</b> · {a.action}<div class="muted xs">{show(a.detail)}</div></span>
                  <span class="muted xs">{fmtDateTime(a.at)}</span>
                </div>
              ))}
            </div>
            {list.length >= limit && <button class="btn ghost" onClick={() => setLimit(limit + 200)}>Muat lebih banyak</button>}
          </Card>
        ) : <Empty>Belum ada catatan.</Empty>}
      </div>
    </>
  );
}
