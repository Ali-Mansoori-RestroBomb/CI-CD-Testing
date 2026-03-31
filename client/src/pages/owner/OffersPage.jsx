import { useState, useEffect, useMemo } from 'react';
import axios from '../../api/axiosInstance.js';
import { useAuthStore } from '../../store/authStore.js';
import Card from '../../components/ui/Card.jsx';
import Button from '../../components/ui/Button.jsx';
import Input from '../../components/ui/Input.jsx';
import Alert from '../../components/ui/Alert.jsx';
import PageHeader from '../../components/ui/PageHeader.jsx';
import EmptyState from '../../components/ui/EmptyState.jsx';
import Skeleton from '../../components/ui/Skeleton.jsx';
import { hasPlanFeature } from '../../config/plans.js';
import AIOffersCard from '../../components/owner/AIOffersCard.jsx';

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
  const [offers, setOffers] = useState([]);
  const [offersLoading, setOffersLoading] = useState(false);
  const [showOfferForm, setShowOfferForm] = useState(false);
  const [editingOfferId, setEditingOfferId] = useState(null);
  const [offerForm, setOfferForm] = useState({
    label: '',
    type: 'percentage',
    value: 10,
    minOrderAmount: '',
    code: '',
    startAt: '',
    endAt: '',
    maxUses: '',
    comboItems: [],
    comboPrice: '',
  });
  const [offerSaving, setOfferSaving] = useState(false);
  const [offerFormError, setOfferFormError] = useState('');
  const [menuItems, setMenuItems] = useState([]);
  const [meRestaurant, setMeRestaurant] = useState(null);

  const fetchBanners = () => {
    if (!restaurantId) return;
    setLoading(true);
    axios
      .get(`/restaurants/${restaurantId}/banners`)
      .then(({ data }) => setBanners(data.banners || []))
      .catch(() => setError('Failed to load banners'))
      .finally(() => setLoading(false));
  };

  const fetchOffers = () => {
    if (!restaurantId) return;
    setOffersLoading(true);
    axios
      .get(`/restaurants/${restaurantId}/offers`)
      .then(({ data }) => setOffers(data.offers || []))
      .catch(() => {})
      .finally(() => setOffersLoading(false));
  };

  useEffect(() => {
    fetchBanners();
    axios
      .get('/restaurants/me')
      .then((r) => setMeRestaurant(r.data))
      .catch(() => setMeRestaurant(null));
  }, [restaurantId]);

  useEffect(() => {
    fetchOffers();
    if (restaurantId) {
      axios.get(`/restaurants/${restaurantId}/menu/items`)
        .then(({ data }) => setMenuItems(data.items || data || []))
        .catch(() => {});
    }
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

  const openAddOffer = (prefillType) => {
    const params = new URLSearchParams(window.location.search);
    const isPrefillCombo = prefillType === 'combo' || params.get('prefill') === 'combo';
    const prefillItemIds = params.get('items')?.split(',').filter(Boolean) || [];
    const prefillPrice = params.get('price') || '';
    const prefillComboItems = isPrefillCombo && prefillItemIds.length > 0
      ? prefillItemIds.map((id) => {
          const m = menuItems.find((mi) => (mi._id || mi.id) === id);
          return { itemId: id, qty: 1, name: m?.name || '' };
        })
      : [];
    setOfferForm({
      label: '',
      type: isPrefillCombo ? 'combo' : 'percentage',
      value: isPrefillCombo ? '' : 10,
      minOrderAmount: '',
      code: '',
      startAt: '',
      endAt: '',
      maxUses: '',
      comboItems: prefillComboItems,
      comboPrice: prefillPrice,
    });
    setEditingOfferId(null);
    setShowOfferForm(true);
    setOfferFormError('');
  };

  const openEditOffer = (offer) => {
    setOfferForm({
      label: offer.label || '',
      type: offer.type || 'percentage',
      value: offer.value ?? 10,
      minOrderAmount: offer.minOrderAmount != null ? offer.minOrderAmount : '',
      code: offer.code || '',
      startAt: offer.startAt ? new Date(offer.startAt).toISOString().slice(0, 16) : '',
      endAt: offer.endAt ? new Date(offer.endAt).toISOString().slice(0, 16) : '',
      maxUses: offer.maxUses != null ? offer.maxUses : '',
      comboItems: offer.type === 'combo' ? (offer.comboItems || []).map((ci) => ({
        itemId: ci.itemId, qty: ci.qty || 1, name: ci.name || '',
      })) : [],
      comboPrice: offer.type === 'combo' ? (offer.comboPrice ?? '') : '',
    });
    setEditingOfferId(offer._id);
    setShowOfferForm(true);
    setOfferFormError('');
  };

  const comboSumIndividual = useMemo(() => {
    if (offerForm.type !== 'combo') return 0;
    return (offerForm.comboItems || []).reduce((sum, ci) => {
      const m = menuItems.find((mi) => (mi._id || mi.id) === ci.itemId);
      return sum + (m?.price ?? 0) * (ci.qty || 1);
    }, 0);
  }, [offerForm.type, offerForm.comboItems, menuItems]);

  const comboSavings = offerForm.type === 'combo' && offerForm.comboPrice
    ? Math.max(0, comboSumIndividual - Number(offerForm.comboPrice))
    : 0;

  const handleOfferSubmit = (e) => {
    e.preventDefault();
    setOfferFormError('');
    if (!offerForm.label?.trim()) {
      setOfferFormError('Label is required');
      return;
    }
    if (!offerForm.startAt || !offerForm.endAt) {
      setOfferFormError('Start and end date are required');
      return;
    }
    if (offerForm.type === 'combo') {
      if (!offerForm.comboItems || offerForm.comboItems.length < 2) {
        setOfferFormError('Combo requires at least 2 items');
        return;
      }
      if (!offerForm.comboPrice || Number(offerForm.comboPrice) <= 0) {
        setOfferFormError('Combo price is required');
        return;
      }
      if (Number(offerForm.comboPrice) >= comboSumIndividual) {
        setOfferFormError('Combo price must be less than sum of individual prices');
        return;
      }
    } else if (offerForm.value == null || offerForm.value === '') {
      setOfferFormError('Value is required');
      return;
    }
    setOfferSaving(true);
    const payload = {
      label: offerForm.label.trim(),
      type: offerForm.type,
      minOrderAmount: offerForm.minOrderAmount !== '' ? Number(offerForm.minOrderAmount) : undefined,
      code: offerForm.code?.trim() || undefined,
      startAt: new Date(offerForm.startAt).toISOString(),
      endAt: new Date(offerForm.endAt).toISOString(),
      maxUses: offerForm.maxUses !== '' ? Number(offerForm.maxUses) : undefined,
    };
    if (offerForm.type === 'combo') {
      payload.comboItems = offerForm.comboItems.map((ci) => ({ itemId: ci.itemId, qty: ci.qty || 1, name: ci.name }));
      payload.comboPrice = Number(offerForm.comboPrice);
    } else {
      payload.value = Number(offerForm.value);
    }
    if (editingOfferId) {
      axios
        .patch(`/restaurants/${restaurantId}/offers/${editingOfferId}`, payload)
        .then(() => { fetchOffers(); setShowOfferForm(false); })
        .catch((err) => setOfferFormError(err.response?.data?.error || 'Update failed'))
        .finally(() => setOfferSaving(false));
    } else {
      axios
        .post(`/restaurants/${restaurantId}/offers`, payload)
        .then(() => { fetchOffers(); setShowOfferForm(false); })
        .catch((err) => setOfferFormError(err.response?.data?.error || 'Create failed'))
        .finally(() => setOfferSaving(false));
    }
  };

  const handleDeleteOffer = (offerId) => {
    if (!window.confirm('Delete this discount offer?')) return;
    setOfferSaving(true);
    axios
      .delete(`/restaurants/${restaurantId}/offers/${offerId}`)
      .then(() => fetchOffers())
      .catch((err) => setError(err.response?.data?.error || 'Delete failed'))
      .finally(() => setOfferSaving(false));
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

      {meRestaurant && hasPlanFeature(meRestaurant, 'deadHourOffers') && restaurantId && (
        <AIOffersCard restaurantId={restaurantId} onActivated={fetchOffers} />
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

      <div className="mt-10">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-semibold text-gray-900">Discount offers</h2>
          <Button onClick={openAddOffer} disabled={offersLoading}>Add discount offer</Button>
        </div>
        {offersLoading ? (
          <Skeleton className="h-24 rounded-xl" />
        ) : offers.length === 0 ? (
          <p className="text-sm text-gray-500">No discount offers. Add one to apply at checkout (e.g. 20% off above ₹500).</p>
        ) : (
          <div className="space-y-3">
            {offers.map((o) => (
              <Card key={o._id} className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-medium text-gray-900">{o.label}</p>
                  <p className="text-xs text-gray-500">
                    {o.type === 'combo'
                      ? `Combo ₹${o.comboPrice} · Save ₹${o.value}`
                      : o.type === 'percentage' ? `${o.value}% off` : `₹${o.value} off`}
                    {o.minOrderAmount != null && o.minOrderAmount > 0 && ` · Min order ₹${o.minOrderAmount}`}
                    {o.code && ` · Code: ${o.code}`}
                    {o.maxUses != null && ` · ${o.usageCount || 0}/${o.maxUses} used`}
                    {' · '}
                    {formatDate(o.startAt)} – {formatDate(o.endAt)}
                    {!o.isActive && ' · Inactive'}
                  </p>
                  {o.type === 'combo' && Array.isArray(o.comboItems) && (
                    <p className="text-xs text-gray-400 mt-0.5">
                      Items: {o.comboItems.map((ci) => `${ci.name}${ci.qty > 1 ? ` x${ci.qty}` : ''}`).join(', ')}
                    </p>
                  )}
                </div>
                <div className="flex gap-2">
                  <Button variant="secondary" size="sm" onClick={() => openEditOffer(o)} disabled={offerSaving}>Edit</Button>
                  <Button variant="danger" size="sm" onClick={() => handleDeleteOffer(o._id)} disabled={offerSaving}>Delete</Button>
                </div>
              </Card>
            ))}
          </div>
        )}
      </div>

      {showOfferForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <Card className="w-full max-w-lg max-h-[90vh] overflow-y-auto">
            <h2 className="text-lg font-semibold text-gray-900 mb-4">
              {editingOfferId ? 'Edit discount offer' : 'Add discount offer'}
            </h2>
            <form onSubmit={handleOfferSubmit} className="space-y-4">
              {offerFormError && <Alert variant="error">{offerFormError}</Alert>}
              <Input
                label="Label"
                value={offerForm.label}
                onChange={(e) => setOfferForm((p) => ({ ...p, label: e.target.value }))}
                placeholder="e.g. 20% off above ₹500"
                required
              />
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="mb-1 block text-sm font-medium text-gray-700">Type</label>
                  <select
                    value={offerForm.type}
                    onChange={(e) => setOfferForm((p) => ({ ...p, type: e.target.value }))}
                    className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
                  >
                    <option value="percentage">Percentage</option>
                    <option value="fixed">Fixed amount</option>
                    <option value="combo">Combo / Bundle</option>
                  </select>
                </div>
                {offerForm.type !== 'combo' && (
                  <Input
                    label={offerForm.type === 'percentage' ? 'Value (%)' : 'Value (₹)'}
                    type="number"
                    min={0}
                    max={offerForm.type === 'percentage' ? 100 : undefined}
                    value={offerForm.value}
                    onChange={(e) => setOfferForm((p) => ({ ...p, value: e.target.value }))}
                    required
                  />
                )}
              </div>
              {offerForm.type === 'combo' && (
                <div className="space-y-3 rounded-lg border border-gray-200 p-3">
                  <p className="text-sm font-medium text-gray-700">Combo items (2–6)</p>
                  {(offerForm.comboItems || []).map((ci, idx) => {
                    const m = menuItems.find((mi) => (mi._id || mi.id) === ci.itemId);
                    return (
                      <div key={idx} className="flex items-center gap-2">
                        <span className="flex-1 text-sm truncate">{ci.name || m?.name || ci.itemId}</span>
                        <span className="text-xs text-gray-400">₹{m?.price ?? '?'}</span>
                        <input
                          type="number" min={1} max={10}
                          value={ci.qty}
                          onChange={(e) => {
                            const next = [...offerForm.comboItems];
                            next[idx] = { ...next[idx], qty: Math.max(1, parseInt(e.target.value, 10) || 1) };
                            setOfferForm((p) => ({ ...p, comboItems: next }));
                          }}
                          className="w-14 rounded border border-gray-300 px-2 py-1 text-sm text-center"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            setOfferForm((p) => ({ ...p, comboItems: p.comboItems.filter((_, i) => i !== idx) }));
                          }}
                          className="text-red-500 text-xs hover:underline"
                        >Remove</button>
                      </div>
                    );
                  })}
                  {(offerForm.comboItems || []).length < 6 && (
                    <select
                      value=""
                      onChange={(e) => {
                        const id = e.target.value;
                        if (!id) return;
                        if (offerForm.comboItems.some((ci) => ci.itemId === id)) return;
                        const m = menuItems.find((mi) => (mi._id || mi.id) === id);
                        setOfferForm((p) => ({
                          ...p,
                          comboItems: [...p.comboItems, { itemId: id, qty: 1, name: m?.name || '' }],
                        }));
                      }}
                      className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
                    >
                      <option value="">+ Add item…</option>
                      {menuItems
                        .filter((mi) => !offerForm.comboItems.some((ci) => ci.itemId === (mi._id || mi.id)))
                        .map((mi) => (
                          <option key={mi._id || mi.id} value={mi._id || mi.id}>
                            {mi.name} — ₹{mi.price}
                          </option>
                        ))}
                    </select>
                  )}
                  <div className="grid grid-cols-2 gap-4 pt-2">
                    <Input
                      label="Combo price (₹)"
                      type="number"
                      min={1}
                      value={offerForm.comboPrice}
                      onChange={(e) => setOfferForm((p) => ({ ...p, comboPrice: e.target.value }))}
                      required
                    />
                    <div className="flex items-end pb-2">
                      <p className="text-sm">
                        {comboSumIndividual > 0 && (
                          <>
                            Individual: ₹{comboSumIndividual}
                            {comboSavings > 0 && <span className="ml-1 text-green-600 font-semibold">Save ₹{comboSavings}</span>}
                          </>
                        )}
                      </p>
                    </div>
                  </div>
                </div>
              )}
              <Input
                label="Min order amount (₹, optional)"
                type="number"
                min={0}
                value={offerForm.minOrderAmount}
                onChange={(e) => setOfferForm((p) => ({ ...p, minOrderAmount: e.target.value }))}
                placeholder="e.g. 500"
              />
              <div className="grid grid-cols-2 gap-4">
                <Input
                  label="Code (optional)"
                  value={offerForm.code}
                  onChange={(e) => setOfferForm((p) => ({ ...p, code: e.target.value }))}
                  placeholder="e.g. SAVE20"
                />
                <Input
                  label="Max uses (optional)"
                  type="number"
                  min={0}
                  value={offerForm.maxUses}
                  onChange={(e) => setOfferForm((p) => ({ ...p, maxUses: e.target.value }))}
                  placeholder="Unlimited"
                />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <Input
                  label="Start"
                  type="datetime-local"
                  value={offerForm.startAt}
                  onChange={(e) => setOfferForm((p) => ({ ...p, startAt: e.target.value }))}
                  required
                />
                <Input
                  label="End"
                  type="datetime-local"
                  value={offerForm.endAt}
                  onChange={(e) => setOfferForm((p) => ({ ...p, endAt: e.target.value }))}
                  required
                />
              </div>
              <div className="flex gap-2 pt-2">
                <Button type="submit" loading={offerSaving} disabled={offerSaving}>{editingOfferId ? 'Update' : 'Add'}</Button>
                <Button type="button" variant="secondary" onClick={() => setShowOfferForm(false)} disabled={offerSaving}>Cancel</Button>
              </div>
            </form>
          </Card>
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
