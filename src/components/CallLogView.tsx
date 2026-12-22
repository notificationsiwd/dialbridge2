import { useMemo, useState } from 'react';
import { Phone, Search, Download, RefreshCw } from 'lucide-react';
import type { CallDirection, CallLogEntry } from '../shared/types';

interface CallLogViewProps {
  logs: CallLogEntry[];
  deviceConnected: boolean;
  onDialNumber: (number: string, contactName?: string) => void;
  onSyncLogs: () => void;
}

const FILTERS: Array<{ id: 'all' | CallDirection; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'incoming', label: 'Incoming' },
  { id: 'outgoing', label: 'Outgoing' },
  { id: 'missed', label: 'Missed' },
  { id: 'rejected', label: 'Rejected' },
];

function formatDuration(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return m > 0 ? `${m}m ${String(rem).padStart(2, '0')}s` : `${rem}s`;
}

function escapeCsvCell(value: string | number): string {
  const str = String(value);
  const safe = /^[=+\-@]/.test(str) ? `'${str}` : str;
  if (/[",\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function CallLogView({
  logs,
  deviceConnected,
  onDialNumber,
  onSyncLogs,
}: CallLogViewProps) {
  const [filter, setFilter] = useState<'all' | CallDirection>('all');
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return logs.filter((entry) => {
      if (filter !== 'all' && entry.direction !== filter) return false;
      if (!q) return true;
      return (
        entry.number.toLowerCase().includes(q) ||
        entry.contactName.toLowerCase().includes(q)
      );
    });
  }, [logs, filter, query]);

  const handleExportCsv = () => {
    const header = 'Number,Contact,Direction,DurationSeconds,SIM,Timestamp\n';
    const rows = filtered
      .map((item) =>
        [
          escapeCsvCell(item.number),
          escapeCsvCell(item.contactName),
          escapeCsvCell(item.direction),
          escapeCsvCell(item.durationSec),
          escapeCsvCell(`SIM ${item.simSlot}`),
          escapeCsvCell(new Date(item.timestamp).toISOString()),
        ].join(',')
      )
      .join('\n');
    const blob = new Blob([header + rows], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'dialbridge-call-log.csv';
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <div className="p-5 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
          {FILTERS.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setFilter(item.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                filter === item.id
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 sm:flex-initial">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search number or contact"
              aria-label="Search call log"
              className="w-full sm:w-56 pl-9 pr-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900"
            />
          </div>
          <button
            type="button"
            disabled={!deviceConnected}
            onClick={onSyncLogs}
            className="flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Sync</span>
          </button>
          <button
            type="button"
            disabled={filtered.length === 0}
            onClick={handleExportCsv}
            className="flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Export CSV</span>
          </button>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="p-12 text-center">
          <h3 className="text-sm font-semibold text-slate-900">
            {logs.length === 0 ? 'No calls recorded yet' : 'No matching calls'}
          </h3>
          <p className="mt-1 text-sm text-slate-500 max-w-md mx-auto">
            {logs.length === 0
              ? 'Place or answer a call using your paired Android APK or the Phone Tester to see live history records here.'
              : 'Try clearing your search text or selecting a different call filter.'}
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                <th className="py-3 px-5">Number</th>
                <th className="py-3 px-4">Type</th>
                <th className="py-3 px-4">SIM</th>
                <th className="py-3 px-4">Time</th>
                <th className="py-3 px-4 text-right">Duration</th>
                <th className="py-3 px-5 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {filtered.map((entry) => (
                <tr key={entry.id} className="hover:bg-slate-50 transition-colors">
                  <td className="py-3 px-5">
                    <div className="font-mono font-medium text-slate-900 tabular-nums">
                      {entry.number}
                    </div>
                    {entry.contactName && (
                      <div className="text-xs text-slate-500">{entry.contactName}</div>
                    )}
                  </td>
                  <td className="py-3 px-4 capitalize text-xs font-medium">
                    <span
                      className={
                        entry.direction === 'missed' || entry.direction === 'rejected'
                          ? 'text-red-600'
                          : entry.direction === 'incoming'
                            ? 'text-emerald-700'
                            : 'text-slate-700'
                      }
                    >
                      {entry.direction}
                    </span>
                  </td>
                  <td className="py-3 px-4 text-xs text-slate-600 tabular-nums">
                    SIM {entry.simSlot}
                  </td>
                  <td className="py-3 px-4 text-xs text-slate-600 font-mono tabular-nums whitespace-nowrap">
                    {new Date(entry.timestamp).toLocaleString([], {
                      month: 'short',
                      day: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </td>
                  <td className="py-3 px-4 text-right text-xs font-mono text-slate-700 tabular-nums">
                    {formatDuration(entry.durationSec)}
                  </td>
                  <td className="py-3 px-5 text-right">
                    <button
                      type="button"
                      onClick={() => onDialNumber(entry.number, entry.contactName)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 rounded-md hover:bg-slate-200 transition-colors whitespace-nowrap shrink-0"
                    >
                      <Phone className="h-3 w-3" />
                      <span>Dial</span>
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
