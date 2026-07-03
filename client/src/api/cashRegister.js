import axios from './axiosInstance.js';

export const openShift = (rid, body) => axios.post(`/restaurants/${rid}/shifts/open`, body);
export const getCurrentShift = (rid) => axios.get(`/restaurants/${rid}/shifts/current`);
export const closeShift = (rid, body) => axios.post(`/restaurants/${rid}/shifts/close`, body);
export const getDailyReport = (rid) => axios.get(`/restaurants/${rid}/shifts/report`);
export const listShifts = (rid) => axios.get(`/restaurants/${rid}/shifts`);
