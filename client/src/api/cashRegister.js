import axios from './axiosInstance.js';

export const openShift = (rid, body) => axios.post(`/restaurants/${rid}/shifts/open`, body);
export const editCurrentShift = (rid, body) => axios.patch(`/restaurants/${rid}/shifts/current`, body);
export const getCurrentShift = (rid) => axios.get(`/restaurants/${rid}/shifts/current`);
export const closeShift = (rid, body) => axios.post(`/restaurants/${rid}/shifts/close`, body);
export const getDailyReport = (rid, shiftId) =>
  axios.get(`/restaurants/${rid}/shifts/report`, shiftId ? { params: { shiftId } } : undefined);
export const listShifts = (rid) => axios.get(`/restaurants/${rid}/shifts`);
