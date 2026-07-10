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
import Badge from '../../components/ui/Badge.jsx';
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

export function getOfferStatus(offer) {
  const now = Date.now();
  if (!offer.isActive) return { label: 'Inactive', variant: 'neutral' };
  const start = offer.startAt ? new Date(offer.startAt).getTime() : 0;
  const end = offer.endAt ? new Date(offer.endAt).getTime() : Infinity;
  if (now > end) return { label: 'Expired', variant: 'neutral' };
  if (now < start) return { label: 'Scheduled', variant: 'warning' };
  return { label: 'Active', variant: 'success' };
}

const STATUS_ORDER = { Active: 0, Scheduled: 1, Inactive: 2, Expired: 3 };

// SVG Icons (inline, no emoji)
function IconTicket({ className = 'w-10 h-10' }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5} aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M16.5 6v.75m0 3v.75m0 3V18M3 6l.75 1.5L3 9l.75 1.5L3 12l.75 1.5L3 15l.75 1.5L3 18h18l-.75-1.5.75-1.5-.75-1.5.75-1.5-.75-1.5.75-1.5-.75-1.5.75-1.5H3z" />
    </svg>
  );
}

function IconImage({ className = 'w-10 h-10' }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5} aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 15.75l5.159-5.159a2.25 2.25 0 013.182 0l5.159 5.159m-1.5-1.5l1.409-1.409a2.25 2.25 0 013.182 0l2.909 2.909m-18 3.75h16.5a1.5 1.5 0 001.5-1.5V6a1.5 1.5 0 00-1.5-1.5H3.75A1.5 1.5 0 002.25 6v12a1.5 1.5 0 001.5 1.5zm10.5-11.25h.008v.008h-.008V8.25zm.375 0a.375.375 0 11-.75 0 .375.375 0 01.75 0z" />
    </svg>
  );
}

function IconPencil({ className = 'w-3.5 h-3.5' }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M16.862 4.487l1.687-1.688a1.875 1.875 0 112.652 2.652L6.832 19.82a4.5 4.5 0 01-1.897 1.13l-2.685.8.8-2.685a4.5 4.5 0 011.13-1.897L16.863 4.487zm0 0L19.5 7.125" />
    </svg>
  );
}

function IconTrash({ className = 'w-3.5 h-3.5' }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M14.74 9l-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 01-2.244 2.077H8.084a2.25 2.25 0 01-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 00-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 013.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 00-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 00-7.5 0" />
    </svg>
  );
}

function IconCopy({ className = 'w-3 h-3' }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 17.25v3.375c0 .621-.504 1.125-1.125 1.125h-9.75a1.125 1.125 0 01-1.125-1.125V7.875c0-.621.504-1.125 1.125-1.125H6.75a9.06 9.06 0 011.5.124m7.5 10.376h3.375c.621 0 1.125-.504 1.125-1.125V11.25c0-4.46-3.243-8.161-7.5-8.876a9.06 9.06 0 00-1.5-.124H9.375c-.621 0-1.125.504-1.125 1.125v3.5m7.5 10.375H9.375a1.125 1.125 0 01-1.125-1.125v-9.25m12 6.625v-1.875a3.375 3.375 0 00-3.375-3.375h-1.5a1.125 1.125 0 01-1.125-1.125v-1.5a3.375 3.375 0 00-3.375-3.375H9.75" />
    </svg>
  );
}

function IconChevronUp({ className = 'w-4 h-4' }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 15.75l7.5-7.5 7.5 7.5" />
    </svg>
  );
}

function IconChevronDown({ className = 'w-4 h-4' }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 8.25l-7.5 7.5-7.5-7.5" />
    </svg>
  );
}

function IconX({ className = 'w-5 h-5' }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
    </svg>
  );
}

function IconSparkles({ className = 'w-4 h-4' }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5} aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M9.813 15.904L9 18.75l-.813-2.846a4.5 4.5 0 00-3.09-3.09L2.25 12l2.846-.813a4.5 4.5 0 003.09-3.09L9 5.25l.813 2.846a4.5 4.5 0 003.09 3.09L15.75 12l-2.846.813a4.5 4.5 0 00-3.09 3.09zM18.259 8.715L18 9.75l-.259-1.035a3.375 3.375 0 00-2.455-2.456L14.25 6l1.036-.259a3.375 3.375 0 002.455-2.456L18 2.25l.259 1.035a3.375 3.375 0 002.456 2.456L21.75 6l-1.035.259a3.375 3.375 0 00-2.456 2.456zM16.894 20.567L16.5 21.75l-.394-1.183a2.25 2.25 0 00-1.423-1.423L13.5 18.75l1.183-.394a2.25 2.25 0 001.423-1.423l.394-1.183.394 1.183a2.25 2.25 0 001.423 1.423l1.183.394-1.183.394a2.25 2.25 0 00-1.423 1.423z" />
    </svg>
  );
}

function IconImagePlaceholder({ className = 'w-8 h-8' }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5} aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 15.75l5.159-5.159a2.25 2.25 0 013.182 0l5.159 5.159m-1.5-1.5l1.409-1.409a2.25 2.25 0 013.182 0l2.909 2.909m-18 3.75h16.5a1.5 1.5 0 001.5-1.5V6a1.5 1.5 0 00-1.5-1.5H3.75A1.5 1.5 0 002.25 6v12a1.5 1.5 0 001.5 1.5zm10.5-11.25h.008v.008h-.008V8.25zm.375 0a.375.375 0 11-.75 0 .375.375 0 01.75 0z" />
    </svg>
  );
}

const selectCls = 'w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500/20';

// ─── Active-hours helpers ─────────────────────────────────────────────────────
const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** Convert HH:MM string to minutes from midnight */
function timeToMinutes(hhmm) {
  if (!hhmm) return 0;
  const [h, m] = hhmm.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

/** Convert minutes from midnight to HH:MM string */
function minutesToTime(mins) {
  if (mins == null) return '';
  const h = Math.floor(mins / 60) % 24;
  const m = mins % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** Format minutes-from-midnight to e.g. "4:00 PM" */
function minutesToDisplay(mins) {
  if (mins == null) return '';
  const h = Math.floor(mins / 60) % 24;
  const m = mins % 60;
  const ampm = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 || 12;
  return m === 0 ? `${h12} ${ampm}` : `${h12}:${String(m).padStart(2, '0')} ${ampm}`;
}

/** Format a days array [1,2,3,4,5] to "Mon–Fri" or "Daily" etc. */
function formatDays(days) {
  if (!days || days.length === 0) return 'Daily';
  if (days.length === 7) return 'Daily';
  const sorted = [...days].sort((a, b) => a - b);
  if (sorted.length === 1) return DAY_LABELS[sorted[0]];
  // Detect a contiguous run like Mon–Fri
  const isContiguous = sorted.every((d, i) => i === 0 || d === sorted[i - 1] + 1);
  if (isContiguous && sorted.length >= 2) {
    return `${DAY_LABELS[sorted[0]]}–${DAY_LABELS[sorted[sorted.length - 1]]}`;
  }
  return sorted.map((d) => DAY_LABELS[d]).join(', ');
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
    // dish-scope (Part A): 'all' = all items, 'specific' = itemIds list
    scopeMode: 'all',
    itemIds: [],
    // price-override builder (B5)
    priceOverrides: [], // [{ itemId, newPrice }]
    // active hours (C3)
    activeHoursEnabled: false,
    activeHoursFrom: '',   // HH:MM
    activeHoursTo: '',     // HH:MM
    activeDays: [],        // [0-6], empty = every day
    activeDaysMode: 'all', // 'all' | 'custom'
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
    e.target.value = ''; // allow re-selecting the same file after an error
    if (!file) return;
    if (file.type && !file.type.startsWith('image/')) {
      setFormError(`That file is not an image (${file.type}). Please choose an image file.`);
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      setFormError(`Image is too large (${(file.size / (1024 * 1024)).toFixed(1)} MB). Maximum allowed is 8 MB.`);
      return;
    }
    setFormError('');
    setUploadingImage(true);
    const reader = new FileReader();
    reader.onerror = () => {
      setFormError('Could not read that file. Please try a different image.');
      setUploadingImage(false);
    };
    reader.onload = () => {
      const dataUrl = reader.result;
      axios
        .post('/public/upload-photo', { image: dataUrl })
        .then(({ data }) => setForm((p) => ({ ...p, imageUrl: data.url || '' })))
        .catch((err) => setFormError(err.response?.data?.error || 'Image upload failed. Please try again.'))
        .finally(() => setUploadingImage(false));
    };
    reader.readAsDataURL(file);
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
      scopeMode: 'all',
      itemIds: [],
      priceOverrides: [],
      activeHoursEnabled: false,
      activeHoursFrom: '',
      activeHoursTo: '',
      activeDays: [],
      activeDaysMode: 'all',
    });
    setEditingOfferId(null);
    setShowOfferForm(true);
    setOfferFormError('');
  };

  const openEditOffer = (offer) => {
    const existingItemIds = Array.isArray(offer.itemIds) && offer.itemIds.length > 0 ? offer.itemIds : [];
    const hasDailyWindow = offer.dailyWindow && (offer.dailyWindow.start != null || offer.dailyWindow.end != null);
    const existingDays = Array.isArray(offer.days) ? offer.days : [];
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
      scopeMode: existingItemIds.length > 0 ? 'specific' : 'all',
      itemIds: existingItemIds,
      // price-override builder
      priceOverrides: offer.type === 'price_override' ? (offer.priceOverrides || []).map((po) => ({
        itemId: po.itemId,
        newPrice: po.newPrice != null ? String(po.newPrice) : '',
      })) : [],
      // active hours
      activeHoursEnabled: hasDailyWindow,
      activeHoursFrom: hasDailyWindow ? minutesToTime(offer.dailyWindow.start) : '',
      activeHoursTo: hasDailyWindow ? minutesToTime(offer.dailyWindow.end) : '',
      activeDays: existingDays,
      activeDaysMode: existingDays.length > 0 ? 'custom' : 'all',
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
    } else if (offerForm.type === 'price_override') {
      // no value required — priceOverrides will be validated below
    } else if (offerForm.value == null || offerForm.value === '') {
      setOfferFormError('Value is required');
      return;
    }
    setOfferSaving(true);
    const payload = {
      label: offerForm.label.trim(),
      type: offerForm.type,
      startAt: new Date(offerForm.startAt).toISOString(),
      endAt: new Date(offerForm.endAt).toISOString(),
    };
    if (offerForm.type === 'price_override') {
      // Drop rows with no itemId or zero/empty newPrice
      const validOverrides = (offerForm.priceOverrides || [])
        .filter((r) => r.itemId && Number(r.newPrice) > 0)
        .map((r) => ({ itemId: r.itemId, newPrice: Number(r.newPrice) }));
      payload.priceOverrides = validOverrides;
    } else if (offerForm.type === 'combo') {
      payload.comboItems = offerForm.comboItems.map((ci) => ({ itemId: ci.itemId, qty: ci.qty || 1, name: ci.name }));
      payload.comboPrice = Number(offerForm.comboPrice);
      payload.minOrderAmount = offerForm.minOrderAmount !== '' ? Number(offerForm.minOrderAmount) : undefined;
      payload.code = offerForm.code?.trim() || undefined;
      payload.maxUses = offerForm.maxUses !== '' ? Number(offerForm.maxUses) : undefined;
    } else {
      payload.value = Number(offerForm.value);
      payload.minOrderAmount = offerForm.minOrderAmount !== '' ? Number(offerForm.minOrderAmount) : undefined;
      payload.code = offerForm.code?.trim() || undefined;
      payload.maxUses = offerForm.maxUses !== '' ? Number(offerForm.maxUses) : undefined;
      // dish-scope: include itemIds only when "specific" mode and at least one item selected
      if (offerForm.scopeMode === 'specific' && offerForm.itemIds.length > 0) {
        payload.itemIds = offerForm.itemIds;
      }
    }
    // Active hours: include dailyWindow + days when enabled
    if (offerForm.activeHoursEnabled && offerForm.activeHoursFrom && offerForm.activeHoursTo) {
      payload.dailyWindow = {
        start: timeToMinutes(offerForm.activeHoursFrom),
        end: timeToMinutes(offerForm.activeHoursTo),
      };
      if (offerForm.activeDaysMode === 'custom' && offerForm.activeDays.length > 0) {
        payload.days = [...offerForm.activeDays].sort((a, b) => a - b);
      }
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

  const sortedOffers = useMemo(() => {
    return [...offers].sort((a, b) => {
      const sa = getOfferStatus(a);
      const sb = getOfferStatus(b);
      return (STATUS_ORDER[sa.label] ?? 4) - (STATUS_ORDER[sb.label] ?? 4);
    });
  }, [offers]);

  if (!restaurantId) return null;

  return (
    <div className="mx-auto max-w-4xl space-y-10">
      <PageHeader
        title="Offers"
        description="Create discount offers and promo banners shown on your customer menu."
        actions={
          <Button onClick={openAddOffer}>
            Add discount offer
          </Button>
        }
      />

      {error && (
        <Alert variant="error" className="mb-2">
          {error}
        </Alert>
      )}

      {/* AI Suggested Offers — plan gated */}
      {meRestaurant && hasPlanFeature(meRestaurant, 'deadHourOffers') && restaurantId && (
        <section>
          <div className="mb-3 flex items-center gap-2">
            <span className="text-primary-600">
              <IconSparkles className="w-4 h-4" />
            </span>
            <h2 className="text-base font-semibold text-gray-900">AI-Suggested Offers</h2>
            <span className="text-xs text-gray-500">Powered by Sling Brain — dead-hour deal suggestions</span>
          </div>
          <AIOffersCard restaurantId={restaurantId} onActivated={fetchOffers} />
        </section>
      )}

      {/* Discount Offers */}
      <section>
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <h2 className="text-xl font-semibold text-gray-900">Discount Offers</h2>
            {offers.length > 0 && (
              <span className="text-sm text-gray-400 font-normal">({offers.length})</span>
            )}
          </div>
          <Button variant="secondary" size="sm" onClick={openAddOffer} disabled={offersLoading}>
            Add offer
          </Button>
        </div>

        {offersLoading ? (
          <div className="space-y-3">
            <Skeleton className="h-24 rounded-xl" />
            <Skeleton className="h-24 rounded-xl" />
          </div>
        ) : sortedOffers.length === 0 ? (
          <EmptyState
            icon={<IconTicket className="w-10 h-10" />}
            title="No discount offers yet"
            description="Add offers like 20% off above ₹500 or combo deals to boost orders."
            action={
              <Button onClick={openAddOffer}>
                Add discount offer
              </Button>
            }
          />
        ) : (
          <div className="space-y-3">
            {sortedOffers.map((o) => {
              const status = getOfferStatus(o);
              return (
                <Card key={o._id} hover className="transition-shadow duration-150">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:gap-4">
                    {/* Type badge pill */}
                    <div className="shrink-0">
                      {o.type === 'percentage' && (
                        <span className="bg-orange-100 text-orange-700 border border-orange-200 text-sm font-semibold px-2.5 py-1 rounded-full">
                          {o.value}% off
                        </span>
                      )}
                      {o.type === 'fixed' && (
                        <span className="bg-blue-100 text-blue-700 border border-blue-200 text-sm font-semibold px-2.5 py-1 rounded-full">
                          ₹{o.value} off
                        </span>
                      )}
                      {o.type === 'combo' && (
                        <span className="bg-purple-100 text-purple-700 border border-purple-200 text-sm font-semibold px-2.5 py-1 rounded-full flex flex-col items-center leading-tight">
                          <span>Combo</span>
                          {o.comboPrice != null && (
                            <span className="text-xs font-normal text-purple-500">₹{o.comboPrice}</span>
                          )}
                        </span>
                      )}
                      {o.type === 'price_override' && (
                        <span className="bg-amber-100 text-amber-700 border border-amber-200 text-sm font-semibold px-2.5 py-1 rounded-full">
                          Price change
                        </span>
                      )}
                    </div>

                    {/* Center info */}
                    <div className="flex-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 mb-0.5">
                        <p className="font-semibold text-gray-900 text-base">{o.label}</p>
                        <Badge variant={status.variant}>{status.label}</Badge>
                      </div>
                      <p className="text-xs text-gray-500 mb-1">
                        {formatDate(o.startAt)} – {formatDate(o.endAt)}
                      </p>
                      {o.minOrderAmount != null && o.minOrderAmount > 0 && (
                        <p className="text-xs text-gray-400">Min order ₹{o.minOrderAmount}</p>
                      )}

                      {/* Promo code chip */}
                      {o.code && (
                        <button
                          type="button"
                          onClick={() => navigator.clipboard.writeText(o.code)}
                          className="mt-1.5 inline-flex items-center gap-1.5 rounded-full border border-gray-200 bg-gray-50 px-3 py-1 text-xs font-mono text-gray-700 cursor-pointer hover:bg-gray-100 transition-colors duration-150"
                          title="Copy code"
                          aria-label={`Copy promo code ${o.code}`}
                        >
                          <IconCopy className="w-3 h-3" />
                          {o.code}
                        </button>
                      )}

                      {/* Usage */}
                      {o.maxUses != null ? (
                        <p className="mt-1 text-xs text-gray-500">{o.usageCount || 0}/{o.maxUses} used</p>
                      ) : o.usageCount ? (
                        <p className="mt-1 text-xs text-gray-500">Unlimited · {o.usageCount} used</p>
                      ) : null}

                      {/* Combo items chips */}
                      {o.type === 'combo' && Array.isArray(o.comboItems) && o.comboItems.length > 0 && (
                        <div className="mt-2 flex flex-wrap gap-1">
                          {o.comboItems.map((ci, idx) => (
                            <span
                              key={idx}
                              className="inline-flex items-center rounded-full bg-gray-100 px-2 py-0.5 text-xs text-gray-600"
                            >
                              {ci.name || ci.itemId}{ci.qty > 1 ? ` ×${ci.qty}` : ''}
                            </span>
                          ))}
                        </div>
                      )}

                      {/* Price-override rows */}
                      {o.type === 'price_override' && Array.isArray(o.priceOverrides) && o.priceOverrides.length > 0 && (
                        <div className="mt-2 space-y-0.5">
                          {o.priceOverrides.map((po, idx) => {
                            const m = menuItems.find((mi) => (mi._id || mi.id) === po.itemId);
                            return (
                              <div key={idx} className="flex items-center gap-1.5 text-xs">
                                <span className="text-gray-700 font-medium">{m?.name || po.itemId}</span>
                                {m?.price != null && (
                                  <span className="text-gray-400 line-through">₹{m.price}</span>
                                )}
                                <span className="text-gray-400">→</span>
                                <span className="text-amber-700 font-semibold">₹{po.newPrice}</span>
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {/* Dish-scope chips for %/fixed offers */}
                      {(o.type === 'percentage' || o.type === 'fixed') && (
                        <div className="mt-2 flex flex-wrap items-center gap-1">
                          <span className="text-xs text-gray-400 mr-0.5">Applies to:</span>
                          {Array.isArray(o.itemIds) && o.itemIds.length > 0 ? (
                            o.itemIds.map((id) => {
                              const m = menuItems.find((mi) => (mi._id || mi.id) === id);
                              return (
                                <span
                                  key={id}
                                  className="inline-flex items-center rounded-full bg-orange-50 border border-orange-200 px-2 py-0.5 text-xs text-orange-700"
                                >
                                  {m?.name || id}
                                </span>
                              );
                            })
                          ) : (
                            <span className="text-xs text-gray-400">All items</span>
                          )}
                        </div>
                      )}

                      {/* Active hours window display */}
                      {o.dailyWindow && (o.dailyWindow.start != null || o.dailyWindow.end != null) && (
                        <div className="mt-1.5 flex items-center gap-1.5 text-xs text-gray-500">
                          <svg className="w-3.5 h-3.5 shrink-0 text-gray-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
                            <path strokeLinecap="round" strokeLinejoin="round" d="M12 6v6l4 2m-4-10a9 9 0 110 18A9 9 0 0112 2z" />
                          </svg>
                          <span>
                            {formatDays(o.days)} · {minutesToDisplay(o.dailyWindow.start)}–{minutesToDisplay(o.dailyWindow.end)}
                          </span>
                        </div>
                      )}
                    </div>

                    {/* Actions */}
                    <div className="flex items-center gap-2 shrink-0 self-end sm:self-start">
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => openEditOffer(o)}
                        disabled={offerSaving}
                        aria-label={`Edit offer ${o.label}`}
                      >
                        <span className="flex items-center gap-1">
                          <IconPencil />
                          Edit
                        </span>
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => handleDeleteOffer(o._id)}
                        disabled={offerSaving}
                        className="text-red-600 hover:text-red-700"
                        aria-label={`Delete offer ${o.label}`}
                      >
                        <IconTrash />
                      </Button>
                    </div>
                  </div>
                </Card>
              );
            })}
          </div>
        )}
      </section>

      {/* Promo Banners */}
      <section>
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h2 className="text-xl font-semibold text-gray-900">Promo Banners</h2>
            <p className="text-sm text-gray-500">Images shown on your customer menu (max {MAX_BANNERS})</p>
          </div>
          <Button
            variant="secondary"
            size="sm"
            onClick={openAdd}
            disabled={banners.length >= MAX_BANNERS || loading}
          >
            Add banner
          </Button>
        </div>

        {loading ? (
          <div className="space-y-3">
            <Skeleton className="h-24 rounded-xl" />
            <Skeleton className="h-24 rounded-xl" />
          </div>
        ) : banners.length === 0 ? (
          <EmptyState
            icon={<IconImage className="w-10 h-10" />}
            title="No banners yet"
            description="Add banner images to show promotions and offers on your customer menu."
            action={
              <Button variant="secondary" onClick={openAdd}>
                Add banner
              </Button>
            }
          />
        ) : (
          <div className="space-y-3">
            {banners.map((b, i) => (
              <Card key={i} padding="none" className="overflow-hidden transition-shadow duration-150 hover:shadow-md">
                <div className="flex flex-col sm:flex-row">
                  {/* Thumbnail */}
                  <div className="w-full shrink-0 bg-gray-100 sm:w-28 h-20 sm:h-24 flex items-center justify-center">
                    {b.imageUrl ? (
                      <img
                        src={b.imageUrl}
                        alt={b.title || 'Banner'}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex flex-col items-center justify-center text-gray-300 gap-1">
                        <IconImagePlaceholder className="w-8 h-8" />
                        <span className="text-xs text-gray-400">No image</span>
                      </div>
                    )}
                  </div>

                  {/* Info + actions */}
                  <div className="flex flex-1 flex-col justify-between gap-2 p-4 sm:flex-row sm:items-center">
                    <div className="min-w-0 flex-1">
                      <p className="font-medium text-gray-900 truncate">{b.title || 'Untitled'}</p>
                      {(b.startAt || b.endAt) && (
                        <p className="text-xs text-gray-500 mt-0.5">
                          {formatDate(b.startAt)} – {formatDate(b.endAt)}
                        </p>
                      )}
                      {b.link && (
                        <p className="text-xs text-gray-400 truncate mt-0.5" title={b.link}>
                          {b.link}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-gray-200 bg-white text-gray-500 hover:bg-gray-50 disabled:opacity-40 disabled:cursor-not-allowed transition-colors duration-150 cursor-pointer"
                        disabled={saving || i === 0}
                        onClick={() => moveBanner(i, -1)}
                        aria-label="Move banner up"
                      >
                        <IconChevronUp className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-gray-200 bg-white text-gray-500 hover:bg-gray-50 disabled:opacity-40 disabled:cursor-not-allowed transition-colors duration-150 cursor-pointer"
                        disabled={saving || i === banners.length - 1}
                        onClick={() => moveBanner(i, 1)}
                        aria-label="Move banner down"
                      >
                        <IconChevronDown className="w-4 h-4" />
                      </button>
                      <Button variant="secondary" size="sm" onClick={() => openEdit(i)}>
                        <span className="flex items-center gap-1">
                          <IconPencil />
                          Edit
                        </span>
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => handleDelete(i)}
                        disabled={saving}
                        className="text-red-600 hover:text-red-700"
                        aria-label={`Delete banner ${b.title || i + 1}`}
                      >
                        <IconTrash />
                      </Button>
                    </div>
                  </div>
                </div>
              </Card>
            ))}
          </div>
        )}
      </section>

      {/* Offer Form Modal */}
      {showOfferForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <Card padding="none" className="w-full max-w-lg max-h-[90vh] overflow-y-auto">
            <div className="p-6">
              {/* Modal header */}
              <div className="flex items-center justify-between border-b border-gray-100 pb-4 mb-5">
                <h2 className="text-lg font-semibold text-gray-900">
                  {editingOfferId ? 'Edit discount offer' : 'Add discount offer'}
                </h2>
                <button
                  type="button"
                  onClick={() => setShowOfferForm(false)}
                  className="inline-flex items-center justify-center rounded-lg p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-600 transition-colors duration-150 cursor-pointer"
                  aria-label="Close"
                >
                  <IconX className="w-5 h-5" />
                </button>
              </div>

              <form onSubmit={handleOfferSubmit} className="space-y-5">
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
                    <label className="mb-1.5 block text-sm font-medium text-gray-700" htmlFor="offer-type">Type</label>
                    <select
                      id="offer-type"
                      value={offerForm.type}
                      onChange={(e) => setOfferForm((p) => ({ ...p, type: e.target.value }))}
                      className={selectCls}
                    >
                      <option value="percentage">Percentage</option>
                      <option value="fixed">Fixed amount</option>
                      <option value="combo">Combo / Bundle</option>
                      <option value="price_override">Price change (happy hour)</option>
                    </select>
                  </div>
                  {offerForm.type !== 'combo' && offerForm.type !== 'price_override' && (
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

                {/* Applies-to: dish-scope control (percentage / fixed only) */}
                {(offerForm.type === 'percentage' || offerForm.type === 'fixed') && (
                  <div className="rounded-lg border border-gray-100 bg-gray-50/50 p-4 space-y-3">
                    <p className="text-sm font-medium text-gray-700">Applies to</p>
                    <div className="flex items-center gap-6">
                      <label className="flex items-center gap-2 cursor-pointer text-sm text-gray-700">
                        <input
                          type="radio"
                          name="scope-mode"
                          value="all"
                          checked={offerForm.scopeMode === 'all'}
                          onChange={() => setOfferForm((p) => ({ ...p, scopeMode: 'all', itemIds: [] }))}
                          className="h-4 w-4 text-primary-600 border-gray-300 focus:ring-primary-500"
                        />
                        All items
                      </label>
                      <label className="flex items-center gap-2 cursor-pointer text-sm text-gray-700">
                        <input
                          type="radio"
                          name="scope-mode"
                          value="specific"
                          checked={offerForm.scopeMode === 'specific'}
                          onChange={() => setOfferForm((p) => ({ ...p, scopeMode: 'specific' }))}
                          className="h-4 w-4 text-primary-600 border-gray-300 focus:ring-primary-500"
                          aria-label="Specific dishes"
                        />
                        Specific dishes
                      </label>
                    </div>
                    {offerForm.scopeMode === 'specific' && (
                      <div className="space-y-2 pt-1">
                        {/* Selected items chips */}
                        {offerForm.itemIds.length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {offerForm.itemIds.map((id) => {
                              const m = menuItems.find((mi) => (mi._id || mi.id) === id);
                              return (
                                <span
                                  key={id}
                                  className="inline-flex items-center gap-1 rounded-full bg-orange-100 border border-orange-200 px-2.5 py-0.5 text-xs font-medium text-orange-700"
                                >
                                  {m?.name || id}
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setOfferForm((p) => ({
                                        ...p,
                                        itemIds: p.itemIds.filter((i) => i !== id),
                                      }))
                                    }
                                    className="ml-0.5 rounded-full text-orange-500 hover:text-orange-700 cursor-pointer"
                                    aria-label={`Remove ${m?.name || id}`}
                                  >
                                    <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
                                      <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                                    </svg>
                                  </button>
                                </span>
                              );
                            })}
                          </div>
                        )}
                        {/* Dish picker dropdown */}
                        {menuItems.filter((mi) => !offerForm.itemIds.includes(mi._id || mi.id)).length > 0 && (
                          <div>
                            <label className="mb-1.5 block text-sm font-medium text-gray-700" htmlFor="dish-scope-add">Add dish</label>
                            <select
                              id="dish-scope-add"
                              value=""
                              onChange={(e) => {
                                const id = e.target.value;
                                if (!id) return;
                                if (offerForm.itemIds.includes(id)) return;
                                setOfferForm((p) => ({ ...p, itemIds: [...p.itemIds, id] }));
                              }}
                              className={selectCls}
                              aria-label="Add dish"
                            >
                              <option value="">+ Add dish…</option>
                              {menuItems
                                .filter((mi) => !offerForm.itemIds.includes(mi._id || mi.id))
                                .map((mi) => (
                                  <option key={mi._id || mi.id} value={mi._id || mi.id}>
                                    {mi.name} — ₹{mi.price}
                                  </option>
                                ))}
                            </select>
                          </div>
                        )}
                        {offerForm.itemIds.length === 0 && (
                          <p className="text-xs text-gray-400">Select at least one dish to scope this discount.</p>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {offerForm.type === 'combo' && (
                  <div className="rounded-lg border border-orange-100 bg-orange-50/50 p-4 space-y-3">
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
                            aria-label={`Quantity for ${ci.name || ci.itemId}`}
                            onChange={(e) => {
                              const next = [...offerForm.comboItems];
                              next[idx] = { ...next[idx], qty: Math.max(1, parseInt(e.target.value, 10) || 1) };
                              setOfferForm((p) => ({ ...p, comboItems: next }));
                            }}
                            className="w-14 rounded-lg border border-gray-300 px-2 py-1 text-sm text-center focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500/20"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              setOfferForm((p) => ({ ...p, comboItems: p.comboItems.filter((_, i) => i !== idx) }));
                            }}
                            className="text-red-500 text-xs hover:underline cursor-pointer"
                          >Remove</button>
                        </div>
                      );
                    })}
                    {(offerForm.comboItems || []).length < 6 && (
                      <div>
                        <label className="mb-1.5 block text-sm font-medium text-gray-700" htmlFor="combo-add-item">Add item</label>
                        <select
                          id="combo-add-item"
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
                          className={selectCls}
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
                      </div>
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
                        {comboSumIndividual > 0 && (
                          <div className="space-y-1">
                            <p className="text-xs text-gray-500">Individual: ₹{comboSumIndividual}</p>
                            {comboSavings > 0 && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-green-100 px-2.5 py-1 text-xs font-medium text-green-700">
                                Save ₹{comboSavings}
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {/* Price-override builder (B5) */}
                {offerForm.type === 'price_override' && (
                  <div className="rounded-lg border border-amber-100 bg-amber-50/50 p-4 space-y-3">
                    <p className="text-sm font-medium text-gray-700">Price overrides</p>
                    <p className="text-xs text-gray-500">Set a new (lower) price per dish during this window. Applies automatically — no code needed.</p>
                    {/* Existing rows */}
                    {(offerForm.priceOverrides || []).map((row, idx) => {
                      const m = menuItems.find((mi) => (mi._id || mi.id) === row.itemId);
                      return (
                        <div key={idx} className="flex items-center gap-2">
                          {/* Read-only dish name display */}
                          <input
                            type="text"
                            readOnly
                            value={m?.name || row.itemId}
                            aria-label={m?.name || row.itemId}
                            className="flex-1 rounded-lg border border-gray-200 bg-gray-50 px-3 py-1.5 text-sm text-gray-700 cursor-default"
                          />
                          {m?.price != null && (
                            <span className="text-xs text-gray-400 whitespace-nowrap">₹{m.price}</span>
                          )}
                          <svg className="w-4 h-4 shrink-0 text-gray-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
                            <path strokeLinecap="round" strokeLinejoin="round" d="M17 8l4 4m0 0l-4 4m4-4H3" />
                          </svg>
                          <input
                            type="number"
                            min={0}
                            value={row.newPrice}
                            aria-label={`new price for ${m?.name || row.itemId}`}
                            placeholder="₹ new"
                            onChange={(e) => {
                              const next = [...offerForm.priceOverrides];
                              next[idx] = { ...next[idx], newPrice: e.target.value };
                              setOfferForm((p) => ({ ...p, priceOverrides: next }));
                            }}
                            className="w-24 rounded-lg border border-gray-300 px-2 py-1.5 text-sm text-center focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500/20"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              setOfferForm((p) => ({
                                ...p,
                                priceOverrides: p.priceOverrides.filter((_, i) => i !== idx),
                              }));
                            }}
                            className="text-red-500 text-xs hover:underline cursor-pointer shrink-0"
                          >Remove</button>
                        </div>
                      );
                    })}
                    {/* Add dish dropdown */}
                    {menuItems.filter((mi) => !(offerForm.priceOverrides || []).some((r) => r.itemId === (mi._id || mi.id))).length > 0 && (
                      <div>
                        <label className="mb-1.5 block text-sm font-medium text-gray-700" htmlFor="po-add-dish">Add dish to override</label>
                        <select
                          id="po-add-dish"
                          value=""
                          onChange={(e) => {
                            const id = e.target.value;
                            if (!id) return;
                            if ((offerForm.priceOverrides || []).some((r) => r.itemId === id)) return;
                            setOfferForm((p) => ({
                              ...p,
                              priceOverrides: [...(p.priceOverrides || []), { itemId: id, newPrice: '' }],
                            }));
                          }}
                          aria-label="Add dish to override"
                          className={selectCls}
                        >
                          <option value="">+ Add dish…</option>
                          {menuItems
                            .filter((mi) => !(offerForm.priceOverrides || []).some((r) => r.itemId === (mi._id || mi.id)))
                            .map((mi) => (
                              <option key={mi._id || mi.id} value={mi._id || mi.id}>
                                {mi.name} — ₹{mi.price}
                              </option>
                            ))}
                        </select>
                      </div>
                    )}
                    {(offerForm.priceOverrides || []).length === 0 && (
                      <p className="text-xs text-gray-400">Add at least one dish to set a happy-hour price.</p>
                    )}
                  </div>
                )}

                {/* Min order / code / max uses (not shown for price_override) */}
                {offerForm.type !== 'price_override' && (
                  <>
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
                  </>
                )}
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

                {/* Active hours (C3) — optional, applies to all types */}
                <div className="rounded-lg border border-gray-100 bg-gray-50/50 p-4 space-y-3">
                  <div className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      id="active-hours-toggle"
                      checked={offerForm.activeHoursEnabled}
                      onChange={(e) => setOfferForm((p) => ({ ...p, activeHoursEnabled: e.target.checked }))}
                      className="h-4 w-4 rounded border-gray-300 text-primary-600 focus:ring-primary-500"
                      aria-label="Set active hours"
                    />
                    <label htmlFor="active-hours-toggle" className="text-sm font-medium text-gray-700 cursor-pointer select-none">
                      Active hours <span className="text-xs text-gray-400 font-normal">(optional — limits to specific time of day)</span>
                    </label>
                  </div>

                  {offerForm.activeHoursEnabled && (
                    <div className="space-y-3 pt-1">
                      <div className="grid grid-cols-2 gap-4">
                        <div>
                          <label className="mb-1.5 block text-sm font-medium text-gray-700" htmlFor="active-hours-from">From</label>
                          <input
                            id="active-hours-from"
                            type="time"
                            value={offerForm.activeHoursFrom}
                            onChange={(e) => setOfferForm((p) => ({ ...p, activeHoursFrom: e.target.value }))}
                            className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500/20"
                            aria-label="From"
                          />
                        </div>
                        <div>
                          <label className="mb-1.5 block text-sm font-medium text-gray-700" htmlFor="active-hours-to">To</label>
                          <input
                            id="active-hours-to"
                            type="time"
                            value={offerForm.activeHoursTo}
                            onChange={(e) => setOfferForm((p) => ({ ...p, activeHoursTo: e.target.value }))}
                            className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500/20"
                            aria-label="To"
                          />
                        </div>
                      </div>

                      {/* Day-of-week toggles */}
                      <div>
                        <p className="mb-2 text-xs font-medium text-gray-600">Days</p>
                        <div className="flex flex-wrap gap-1.5">
                          {DAY_LABELS.map((label, idx) => {
                            const isSelected = offerForm.activeDaysMode === 'custom'
                              ? offerForm.activeDays.includes(idx)
                              : false;
                            const isAllMode = offerForm.activeDaysMode === 'all';
                            return (
                              <button
                                key={idx}
                                type="button"
                                aria-pressed={isSelected || isAllMode}
                                onClick={() => {
                                  if (offerForm.activeDaysMode === 'all') {
                                    // Switching to custom — select only this day
                                    setOfferForm((p) => ({
                                      ...p,
                                      activeDaysMode: 'custom',
                                      activeDays: [idx],
                                    }));
                                  } else {
                                    // Toggle this day in custom mode
                                    const next = offerForm.activeDays.includes(idx)
                                      ? offerForm.activeDays.filter((d) => d !== idx)
                                      : [...offerForm.activeDays, idx];
                                    if (next.length === 0) {
                                      // All deselected → back to "all" mode
                                      setOfferForm((p) => ({ ...p, activeDaysMode: 'all', activeDays: [] }));
                                    } else {
                                      setOfferForm((p) => ({ ...p, activeDays: next }));
                                    }
                                  }
                                }}
                                className={`rounded-full px-3 py-1 text-xs font-medium border transition-colors duration-150 cursor-pointer ${
                                  isSelected || isAllMode
                                    ? 'bg-orange-100 text-orange-700 border-orange-200'
                                    : 'bg-white text-gray-600 border-gray-200 hover:bg-gray-50'
                                }`}
                              >
                                {label}
                              </button>
                            );
                          })}
                          {offerForm.activeDaysMode === 'custom' && offerForm.activeDays.length > 0 && (
                            <button
                              type="button"
                              onClick={() => setOfferForm((p) => ({ ...p, activeDaysMode: 'all', activeDays: [] }))}
                              className="rounded-full px-3 py-1 text-xs font-medium border border-gray-200 bg-white text-gray-400 hover:bg-gray-50 cursor-pointer transition-colors duration-150"
                            >
                              Every day
                            </button>
                          )}
                        </div>
                        {offerForm.activeDaysMode === 'all' && (
                          <p className="mt-1.5 text-xs text-gray-400">Every day — tap a day to restrict to specific days</p>
                        )}
                      </div>
                    </div>
                  )}
                </div>

                {/* Modal footer */}
                <div className="flex items-center gap-3 pt-4 border-t border-gray-100 mt-2">
                  <Button type="submit" loading={offerSaving} disabled={offerSaving}>
                    {editingOfferId ? 'Update' : 'Add offer'}
                  </Button>
                  <Button type="button" variant="secondary" onClick={() => setShowOfferForm(false)} disabled={offerSaving}>
                    Cancel
                  </Button>
                </div>
              </form>
            </div>
          </Card>
        </div>
      )}

      {/* Banner Form Modal */}
      {showForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <Card padding="none" className="w-full max-w-lg max-h-[90vh] overflow-y-auto">
            <div className="p-6">
              {/* Modal header */}
              <div className="flex items-center justify-between border-b border-gray-100 pb-4 mb-5">
                <h2 className="text-lg font-semibold text-gray-900">
                  {editingIndex !== null ? 'Edit banner' : 'Add banner'}
                </h2>
                <button
                  type="button"
                  onClick={closeForm}
                  className="inline-flex items-center justify-center rounded-lg p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-600 transition-colors duration-150 cursor-pointer"
                  aria-label="Close"
                >
                  <IconX className="w-5 h-5" />
                </button>
              </div>

              <form onSubmit={handleSubmit} className="space-y-5">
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
                  <label className="mb-1.5 block text-sm font-medium text-gray-700" htmlFor="banner-image-upload">Image</label>
                  <div className="flex gap-2 flex-wrap items-center">
                    <input
                      id="banner-image-upload"
                      type="file"
                      accept="image/*"
                      onChange={handleImageUpload}
                      className="text-sm text-gray-600 file:mr-2 file:rounded-lg file:border-0 file:bg-primary-50 file:px-3 file:py-1.5 file:text-primary-700 file:cursor-pointer cursor-pointer"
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
                      className="mt-2 h-20 w-32 rounded-lg object-cover border border-gray-200"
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

                {/* Modal footer */}
                <div className="flex items-center gap-3 pt-4 border-t border-gray-100 mt-2">
                  <Button type="submit" loading={saving} disabled={uploadingImage}>
                    {editingIndex !== null ? 'Save' : 'Add banner'}
                  </Button>
                  <Button type="button" variant="secondary" onClick={closeForm} disabled={saving}>
                    Cancel
                  </Button>
                </div>
              </form>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}
