import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import MobileAppBar from './MobileAppBar.jsx';

const groups = [{ section: 'Support', links: [{ to: '/superadmin/support', label: 'Support Queue' }] }];

describe('MobileAppBar', () => {
  it('titles the page from grouped nav', () => {
    render(
      <MemoryRouter initialEntries={['/superadmin/support']}>
        <MobileAppBar brandName="RestroBomb Admin" sidebarGroups={groups} />
      </MemoryRouter>
    );
    expect(screen.getByText('Support Queue')).toBeInTheDocument();
  });

  it('titles the page from flat links too', () => {
    render(
      <MemoryRouter initialEntries={['/superadmin/alerts']}>
        <MobileAppBar brandName="RestroBomb Admin" sidebarLinks={[{ to: '/superadmin/alerts', label: 'Alerts' }]} />
      </MemoryRouter>
    );
    expect(screen.getByText('Alerts')).toBeInTheDocument();
  });

  it('falls back to the brand name on an unknown path', () => {
    render(
      <MemoryRouter initialEntries={['/superadmin/nowhere']}>
        <MobileAppBar brandName="RestroBomb Admin" sidebarGroups={groups} />
      </MemoryRouter>
    );
    expect(screen.getByText('RestroBomb Admin')).toBeInTheDocument();
  });
});
