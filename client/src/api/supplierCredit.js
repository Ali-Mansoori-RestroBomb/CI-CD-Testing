import axios from './axiosInstance.js';

const d = (p) => p.then((r) => r.data);

// Outlet (flags.supplierCredit)
export const getSupplierDues = (rid) => d(axios.get(`/restaurants/${rid}/expenses/suppliers/dues`));
export const getSupplierStatement = (rid, supplierId, params = {}) => d(axios.get(`/restaurants/${rid}/expenses/suppliers/${supplierId}/statement`, { params }));
export const previewSupplierPayment = (rid, body) => d(axios.post(`/restaurants/${rid}/expenses/supplier-payments/preview`, body));
export const createSupplierPayment = (rid, body) => d(axios.post(`/restaurants/${rid}/expenses/supplier-payments`, body));
export const listSupplierPayments = (rid, params = {}) => d(axios.get(`/restaurants/${rid}/expenses/supplier-payments`, { params }));
export const voidSupplierPayment = (rid, id, reason) => d(axios.post(`/restaurants/${rid}/expenses/supplier-payments/${id}/void`, { reason }));
export const applySupplierAdvance = (rid, id) => d(axios.post(`/restaurants/${rid}/expenses/supplier-payments/${id}/apply-advance`));
export const getPurchases = (rid, params = {}) => d(axios.get(`/restaurants/${rid}/expenses/purchases`, { params }));

// Chain console
export const getChainSuppliers = (params = {}) => d(axios.get('/group/finance/chain-suppliers', { params }));
export const getChainSupplierSuggestions = () => d(axios.get('/group/finance/chain-suppliers/suggestions'));
export const createChainSupplier = (body) => d(axios.post('/group/finance/chain-suppliers', body));
export const updateChainSupplier = (id, body) => d(axios.patch(`/group/finance/chain-suppliers/${id}`, body));
export const getChainSupplierStatement = (id, params = {}) => d(axios.get(`/group/finance/chain-suppliers/${id}/statement`, { params }));
export const previewChainPayment = (body) => d(axios.post('/group/finance/supplier-payments/preview', body));
export const createChainPayment = (body) => d(axios.post('/group/finance/supplier-payments', body));
export const voidChainPayment = (id, reason) => d(axios.post(`/group/finance/supplier-payments/${id}/void`, { reason }));
export const applyChainAdvance = (id) => d(axios.post(`/group/finance/supplier-payments/${id}/apply-advance`));
export const getChainPurchases = (params = {}) => d(axios.get('/group/finance/purchases', { params }));
