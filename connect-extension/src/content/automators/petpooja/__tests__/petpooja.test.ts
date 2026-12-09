import { test, expect, beforeEach } from 'vitest';
import { createPetpoojaAutomator } from '../index';

beforeEach(() => { document.body.innerHTML = ''; document.head.innerHTML = ''; });

test('detect() true when an export-capable marker is present', () => {
  document.body.innerHTML = '<div data-test-id="reports-export-area"></div>';
  const a = createPetpoojaAutomator();
  expect(a.detect()).toBe(true);
});

test('detect() false on an unrelated page', () => {
  document.body.innerHTML = '<div>nothing here</div>';
  const a = createPetpoojaAutomator();
  expect(a.detect()).toBe(false);
});

test('isAuthenticated() false when a login form is present', () => {
  document.body.innerHTML = '<form><input type="password" /></form>';
  const a = createPetpoojaAutomator();
  expect(a.isAuthenticated()).toBe(false);
});

test('isAuthenticated() true when no login form and a user menu is present', () => {
  document.body.innerHTML = '<div data-test-id="user-menu"></div>';
  const a = createPetpoojaAutomator();
  expect(a.isAuthenticated()).toBe(true);
});

test('meta has name petpooja', () => {
  expect(createPetpoojaAutomator().meta.name).toBe('petpooja');
});
