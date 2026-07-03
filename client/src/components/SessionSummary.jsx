import React from 'react';
import { download } from '../api';

const time = (iso) => new Date(iso).toLocaleTimeString();

export default function SessionSummary({ summary, onClose }) {
  if (!summary) return null;
  const { startedAt, endedAt, total, writes, events } = summary;
  const durationSec = Math.max(0, Math.round((new Date(endedAt) - new Date(startedAt)) / 1000));

  // Count by category for the header chips.
  const byCat = {};
  events.forEach((e) => (byCat[e.category] = (byCat[e.category] || 0) + 1));

  function exportJson() {
    download('session-activity.json', JSON.stringify(summary, null, 2), 'application/json');
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal session-modal" onClick={(e) => e.stopPropagation()}>
        <h3 className="modal-title">Session activity</h3>
        <div className="modal-body">
          <div className="muted" style={{ marginBottom: 10 }}>
            {time(startedAt)} – {time(endedAt)} · {durationSec}s · {total} action{total === 1 ? '' : 's'}
            {writes > 0 && ` · ${writes} write${writes === 1 ? '' : 's'}`}
          </div>
          <div className="matrix-summary" style={{ marginBottom: 12 }}>
            {Object.entries(byCat).map(([cat, count]) => (
              <span key={cat} className="chip">
                {cat}: {count}
              </span>
            ))}
          </div>

          {events.length === 0 ? (
            <p className="muted">No tracked activity during this session.</p>
          ) : (
            <div className="struct-wrap" style={{ maxHeight: 360 }}>
              <table className="summary">
                <tbody>
                  {events.map((e, i) => (
                    <tr key={i}>
                      <td className="muted" style={{ whiteSpace: 'nowrap' }}>{time(e.at)}</td>
                      <td>
                        <span className={`tag ${e.write ? 'tag-write' : ''}`}>{e.category}</span>
                      </td>
                      <td style={{ width: '100%' }}>
                        {e.action} {!e.ok && <span className="error">(failed)</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
        <div className="modal-actions">
          {events.length > 0 && (
            <button className="link" onClick={exportJson}>
              ↓ Export log
            </button>
          )}
          <button onClick={onClose}>Done</button>
        </div>
      </div>
    </div>
  );
}
