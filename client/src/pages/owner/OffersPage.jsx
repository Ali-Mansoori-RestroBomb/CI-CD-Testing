import { useState, useEffect } from 'react';
import axios from '../../api/axiosInstance.js';
import { useAuthStore } from '../../store/authStore.js';
import Card from '../../components/ui/Card.jsx';
import Button from '../../components/ui/Button.jsx';
import Input from '../../components/ui/Input.jsx';
import Alert from '../../components/ui/Alert.jsx';
import PageHeader from '../../components/ui/PageHeader.jsx';
import EmptyState from '../../components/ui/EmptyState.jsx';
import Skeleton from '../../components/ui/Skeleton.jsx';

const MAX_BANNERS = 10;
const TITLE_MAX_LENGTH = 200;

const emptyBanner = () => ({
  title: '',
  imageUrl: '',
  link: '',
  startAt: '',
  endAt: '',
  sortOrder: 0,
});

function formatDate(d) {
  if (!d) return '—';
  const dt = new Date(d);
  return dt.toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' });
}

export default function OffersPage() {
  const user = useAuthStore((s) => s.user);
  const restaurantId = user?.restaurantId;
  const [banners, setBanners] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [editingIndex, setEditingIndex] = useState(null);
  const [form, setForm] = useState(emptyBanner());
  const [uploadingImage, setUploadingImage] = useState(false);
  const [formError, setFormError] = useState('');

  const fetchBanners = () => {
    if (!restaurantId) return;
    setLoading(true);
    axios
      .get(`/restaurants/${restaurantId}/banners`)
      .then(({ data }) => setBanners(data.banners || []))
      .catch(() => setError('Failed to load banners'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    fetchBanners();
  }, [restaurantId]);

  const openAdd = () => {
    setForm({ ...emptyBanner(), sortOrder: banners.length });
    setEditingIndex(null);
    setShowForm(true);
    setFormError('');
  };

  const openEdit = (index) => {
    const b = banners[index];
    setForm({
      title: b.title || '',
      imageUrl: b.imageUrl || '',
      link: b.link || '',
      startAt: b.startAt ? new Date(b.startAt).toISOString().slice(0, 16) : '',
      endAt: b.endAt ? new Date(b.endAt).toISOString().slice(0, 16) : '',
      sortOrder: b.sortOrder ?? index,
    });
    setEditingIndex(index);
    setShowForm(true);
    setFormError('');
  };

  const closeForm = () => {
    setShowForm(false);
    setEditingIndex(null);
    setForm(emptyBanner());
    setFormError('');
  };

  const handleImageUpload = (e) => {
    const file = e.target?.files?.[0];
    if (!file || !file.type.startsWith('image/')) return;
    setUploadingImage(true);
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result;
      axios
        .post('/public/upload-photo', { image: dataUrl })
        .then(({ data }) => setForm((p) => ({ ...p, imageUrl: data.url || '' })))
        .catch(() => setFormError('Image upload failed'))
        .finally(() => setUploadingImage(false));
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const validateForm = () => {
    if (!form.title?.trim()) {
      setFormError('Title is required');
      return false;
    }
    if (form.title.length > TITLE_MAX_LENGTH) {
      setFormError(`Title must be at most ${TITLE_MAX_LENGTH} characters`);
      return false;
    }
    if (!form.imageUrl?.trim()) {
      setFormError('Image is required');
      return false;
    }
    if (form.link?.trim()) {
      try {
        new URL(form.link.trim());
      } catch {
        setFormError('Link must be a valid URL');
        return false;
      }
    }
    if (form.startAt && form.endAt && new Date(form.startAt) >= new Date(form.endAt)) {
      setFormError('Start date must be before end date');
      return false;
    }
    return true;
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    setFormError('');
    if (!validateForm() || !restaurantId) return;
    setSaving(true);
    let next = [...banners];
    const payload = {
      title: form.title.trim(),
      imageUrl: form.imageUrl.trim(),
      link: form.link?.trim() || '',
      startAt: form.startAt ? new Date(form.startAt).toISOString() : null,
      endAt: form.endAt ? new Date(form.endAt).toISOString() : null,
      sortOrder: typeof form.sortOrder === 'number' ? form.sortOrder : next.length,
    };
    if (editingIndex !== null) {
      next[editingIndex] = { ...next[editingIndex], ...payload };
    } else {
      if (next.length >= MAX_BANNERS) {
        setFormError(`Maximum ${MAX_BANNERS} banners allowed`);
        setSaving(false);
        return;
      }
      next.push(payload);
    }
    axios
      .patch(`/restaurants/${restaurantId}/banners`, { banners: next })
      .then(({ data }) => {
        setBanners(data.banners || []);
        closeForm();
      })
      .catch((err) => setFormError(err.response?.data?.error || 'Save failed'))
      .finally(() => setSaving(false));
  };

  const handleDelete = (index) => {
    if (!window.confirm('Remove this banner?')) return;
    const next = banners.filter((_, i) => i !== index).map((b, i) => ({ ...b, sortOrder: i }));
    setSaving(true);
    axios
      .patch(`/restaurants/${restaurantId}/banners`, { banners: next })
      .then(({ data }) => setBanners(data.banners || []))
      .catch((err) => setError(err.response?.data?.error || 'Delete failed'))
      .finally(() => setSaving(false));
  };

  const moveBanner = (index, direction) => {
    if (index + direction < 0 || index + direction >= banners.length) return;
    const next = [...banners];
    [next[index], next[index + direction]] = [next[index + direction], next[index]];
    const reordered = next.map((b, i) => ({ ...b, sortOrder: i }));
    setSaving(true);
    axios
      .patch(`/restaurants/${restaurantId}/banners`, { banners: reordered })
      .then(({ data }) => setBanners(data.banners || []))
      .catch((err) => setError(err.response?.data?.error || 'Reorder failed'))
      .finally(() => setSaving(false));
  };

  if (!restaurantId) return null;

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader
        title="Offers"
        description="Manage banners shown on your customer menu. Max 10 banners."
        actions={
          <Button
            onClick={openAdd}
            disabled={banners.length >= MAX_BANNERS || loading}
          >
            Add banner
          </Button>
        }
      />

      {error && (
        <Alert variant="error" className="mb-6">
          {error}
        </Alert>
      )}

      {loading ? (
        <Skeleton className="h-48 rounded-xl" />
      ) : banners.length === 0 ? (
        <EmptyState
          title="No banners yet"
          description="Add a banner to show offers or promotions on your customer menu."
          action={
            <Button onClick={openAdd}>
              Add banner
            </Button>
          }
        />
      ) : (
        <div className="space-y-4">
          {banners.map((b, i) => (
            <Card key={i} padding="none" className="overflow-hidden">
              <div className="flex flex-col sm:flex-row">
                <div className="h-24 w-full shrink-0 bg-gray-100 sm:h-20 sm:w-28">
                  {b.imageUrl ? (
                    <img
                      src={b.imageUrl}
                      alt={b.title || 'Banner'}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full items-center justify-center text-gray-400 text-sm">
                      No image
                    </div>
                  )}
                </div>
                <div className="flex flex-1 flex-col justify-between gap-2 p-4 sm:flex-row sm:items-center">
                  <div className="min-w-0">
                    <p className="font-medium text-gray-900 truncate">{b.title || 'Untitled'}</p>
                    {b.link && (
                      <p className="text-xs text-gray-500 truncate" title={b.link}>
                        Link: {b.link}
                      </p>
                    )}
                    {(b.startAt || b.endAt) && (
                      <p className="text-xs text-gray-500">
                        {formatDate(b.startAt)} – {formatDate(b.endAt)}
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={saving || i === 0}
                      onClick={() => moveBanner(i, -1)}
                    >
                      ↑
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={saving || i === banners.length - 1}
                      onClick={() => moveBanner(i, 1)}
                    >
                      ↓
                    </Button>
                    <Button variant="secondary" size="sm" onClick={() => openEdit(i)}>
                      Edit
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => handleDelete(i)}
                      disabled={saving}
                    >
                      Delete
                    </Button>
                  </div>
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}

      {showForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <Card className="w-full max-w-lg max-h-[90vh] overflow-y-auto">
            <h2 className="text-lg font-semibold text-gray-900 mb-4">
              {editingIndex !== null ? 'Edit banner' : 'Add banner'}
            </h2>
            <form onSubmit={handleSubmit} className="space-y-4">
              {formError && (
                <Alert variant="error">{formError}</Alert>
              )}
              <Input
                label="Title"
                value={form.title}
                onChange={(e) => setForm((p) => ({ ...p, title: e.target.value }))}
                placeholder="e.g. 20% off today"
                maxLength={TITLE_MAX_LENGTH}
                required
              />
              <div>
                <label className="mb-1 block text-sm font-medium text-gray-700">Image</label>
                <div className="flex gap-2 flex-wrap items-center">
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleImageUpload}
                    className="text-sm text-gray-600 file:mr-2 file:rounded-lg file:border-0 file:bg-primary-50 file:px-3 file:py-1.5 file:text-primary-700"
                  />
                  {uploadingImage && <span className="text-sm text-gray-500">Uploading…</span>}
                </div>
                <Input
                  className="mt-2"
                  placeholder="Or paste image URL"
                  value={form.imageUrl}
                  onChange={(e) => setForm((p) => ({ ...p, imageUrl: e.target.value }))}
                />
                {form.imageUrl && (
                  <img
                    src={form.imageUrl}
                    alt="Preview"
                    className="mt-2 h-20 w-32 rounded object-cover border border-gray-200"
                  />
                )}
              </div>
              <Input
                label="Link URL (optional)"
                type="url"
                placeholder="https://..."
                value={form.link}
                onChange={(e) => setForm((p) => ({ ...p, link: e.target.value }))}
              />
              <div className="grid grid-cols-2 gap-4">
                <Input
                  label="Start (optional)"
                  type="datetime-local"
                  value={form.startAt}
                  onChange={(e) => setForm((p) => ({ ...p, startAt: e.target.value }))}
                />
                <Input
                  label="End (optional)"
                  type="datetime-local"
                  value={form.endAt}
                  onChange={(e) => setForm((p) => ({ ...p, endAt: e.target.value }))}
                />
              </div>
              <Input
                label="Order"
                type="number"
                min={0}
                value={form.sortOrder}
                onChange={(e) => setForm((p) => ({ ...p, sortOrder: Number(e.target.value) || 0 }))}
              />
              <div className="flex gap-2 pt-2">
                <Button type="submit" loading={saving} disabled={uploadingImage}>
                  {editingIndex !== null ? 'Save' : 'Add'}
                </Button>
                <Button type="button" variant="secondary" onClick={closeForm} disabled={saving}>
                  Cancel
                </Button>
              </div>
            </form>
          </Card>
        </div>
      )}
    </div>
  );
}
