import axios from './axiosInstance.js';

/**
 * Recipe rules for inventory v2. Mirrors stockV2.js — the `/v2` segment keeps
 * these calls from ever reaching the legacy recipe endpoints, which a flag-off
 * outlet still serves.
 *
 * `match` is empty for a `bill` rule, which cannot ride in a path segment, so
 * the server reads `-` as "empty". Encode everything else: an option label is
 * free text and will contain spaces and slashes.
 */
const base = (rid) => `/restaurants/${rid}/inventory/v2`;
const seg = (match) => (match === '' || match == null ? '-' : encodeURIComponent(match));

export const listRecipes = (rid) => axios.get(`${base(rid)}/recipes`);
export const getRecipe = (rid, scope, match) => axios.get(`${base(rid)}/recipes/${scope}/${seg(match)}`);
export const saveRecipe = (rid, scope, match, body) => axios.put(`${base(rid)}/recipes/${scope}/${seg(match)}`, body);
export const deleteRecipe = (rid, scope, match) => axios.delete(`${base(rid)}/recipes/${scope}/${seg(match)}`);

// Runs the real deduction engine on a made-up order, without writing
// anything — the "Try an order" panel in RecipeEditorSheet.
export const previewDeduction = (rid, body) => axios.post(`${base(rid)}/recipes-preview`, body);
