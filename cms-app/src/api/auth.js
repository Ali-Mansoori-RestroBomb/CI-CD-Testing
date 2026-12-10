import client from './client.js';

export const login = (username, password) =>
  client.post('/cms/auth/login', { username, password }).then((r) => r.data);
export const logout = () => client.post('/cms/auth/logout').then((r) => r.data);
export const me = () => client.get('/cms/auth/me').then((r) => r.data);
export const changePassword = (currentPassword, newPassword) =>
  client.patch('/cms/auth/password', { currentPassword, newPassword }).then((r) => r.data);

//Clean this comment