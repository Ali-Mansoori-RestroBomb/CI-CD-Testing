import { useState, useEffect } from 'react';
import axios from '../../api/axiosInstance.js';
import Card from '../../components/ui/Card.jsx';
import Button from '../../components/ui/Button.jsx';
import Alert from '../../components/ui/Alert.jsx';

export default function LeadsPage() {
  const [leads, setLeads] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [editingId, setEditingId] = useState(null);
  const [notes, setNotes] = useState('');
  const [status, setStatus] = useState('');

  const fetchLeads = () => {
    const params = statusFilter ? { status: statusFilter } : {};
    axios
      .get('/superadmin/leads', { params })
      .then(({ data }) => setLeads(data))
      .catch(() => setError('Failed to load leads'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    fetchLeads();
  }, [statusFilter]);

  const handleUpdate = (leadId) => {
    const payload = {};
    if (status !== undefined && status !== '') payload.status = status;
    if (notes !== undefined) payload.notes = notes;
    if (Object.keys(payload).length === 0) {
      setEditingId(null);
      return;
    }
    axios
      .patch(`/superadmin/leads/${leadId}`, payload)
      .then(() => {
        setEditingId(null);
        setNotes('');
        setStatus('');
        fetchLeads();
      })
      .catch((err) => setError(err.response?.data?.error || 'Update failed'));
  };

  const startEdit = (lead) => {
    setEditingId(lead._id);
    setNotes(lead.notes || '');
    setStatus(lead.status || '');
  };

  const escapeCsv = (v) => {
    if (v == null || v === '') return '';
    const s = String(v).replace(/"/g, '""');
    return s.includes(',') || s.includes('"') || s.includes('\n') ? `"${s}"` : s;
  };

  const handleExportCsv = () => {
    axios
      .get('/superadmin/leads')
      .then(({ data: allLeads }) => {
        const headers = ['name', 'restaurantName', 'city', 'phone', 'email', 'tableCount', 'status', 'notes', 'createdAt'];
        const rows = allLeads.map((l) =>
          headers.map((h) => {
            if (h === 'createdAt') return l[h] ? new Date(l[h]).toISOString() : '';
            return escapeCsv(l[h]);
          })
        );
        const csv = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `leads-${new Date().toISOString().slice(0, 10)}.csv`;
        a.click();
        URL.revokeObjectURL(a.href);
      })
      .catch(() => setError('Failed to export'));
  };

  return (
    <div className="mx-auto max-w-4xl">
      <h1 className="mb-2 text-2xl font-semibold text-gray-900">Leads</h1>
      <p className="mb-6 text-sm text-gray-500">Demo and contact form submissions.</p>

      {error && (
        <Alert variant="error" className="mb-4">
          {error}
        </Alert>
      )}

      <div className="mb-4 flex flex-wrap items-center gap-4">
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-lg border border-gray-300 px-3 py-2 text-sm"
        >
          <option value="">All statuses</option>
          <option value="new">New</option>
          <option value="contacted">Contacted</option>
          <option value="qualified">Qualified</option>
          <option value="converted">Converted</option>
          <option value="lost">Lost</option>
        </select>
        <button
          type="button"
          onClick={handleExportCsv}
          className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-700"
        >
          Export CSV
        </button>
      </div>

      {loading ? (
        <p className="text-gray-500">Loading…</p>
      ) : leads.length === 0 ? (
        <Card>
          <p className="text-gray-500">No leads yet.</p>
        </Card>
      ) : (
        <div className="space-y-4">
          {leads.map((lead) => (
            <Card key={lead._id}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <span className="font-medium text-gray-900">{lead.name || '—'}</span>
                  {lead.restaurantName && (
                    <span className="ml-2 text-gray-600">{lead.restaurantName}</span>
                  )}
                  <span className="ml-2 rounded bg-gray-100 px-2 py-0.5 text-xs">{lead.status}</span>
                </div>
                <span className="text-sm text-gray-500">
                  {lead.createdAt && new Date(lead.createdAt).toLocaleString()}
                </span>
              </div>
              <div className="mt-2 flex flex-wrap gap-4 text-sm text-gray-600">
                {lead.email && <span>{lead.email}</span>}
                {lead.phone && <span>{lead.phone}</span>}
                {lead.city && <span>{lead.city}</span>}
                {lead.tableCount != null && <span>{lead.tableCount} tables</span>}
                {lead.source && <span>Source: {lead.source}</span>}
              </div>
              {lead.notes && (
                <p className="mt-2 text-sm text-gray-700">{lead.notes}</p>
              )}
              {editingId === lead._id ? (
                <div className="mt-3 space-y-2">
                  <input
                    type="text"
                    placeholder="Status"
                    value={status}
                    onChange={(e) => setStatus(e.target.value)}
                    className="w-full rounded border border-gray-300 px-3 py-2 text-sm"
                  />
                  <textarea
                    placeholder="Notes"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    rows={2}
                    className="w-full rounded border border-gray-300 px-3 py-2 text-sm"
                  />
                  <div className="flex gap-2">
                    <Button onClick={() => handleUpdate(lead._id)}>Save</Button>
                    <Button variant="secondary" onClick={() => setEditingId(null)}>
                      Cancel
                    </Button>
                  </div>
                </div>
              ) : (
                <Button variant="secondary" className="mt-2" onClick={() => startEdit(lead)}>
                  Edit
                </Button>
              )}
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
