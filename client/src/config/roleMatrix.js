/**
 * What each built-in role can actually reach, per area.
 *
 * DERIVED from the route files by deriveRoleMatrix.js — do not hand-edit. A
 * test re-derives it and fails if the two disagree, so this cannot quietly rot
 * as routes change. Regenerate with: npm run gen:role-matrix
 *
 * This is what makes the Access panel honest: opening it for a Kitchen member
 * shows the access Kitchen genuinely has, already selected, instead of a row of
 * Nones that imply they can do nothing.
 *
 *   full    the role has at least one write route in the area
 *   choose  reads only
 *   none    cannot reach the area at all
 */
export const ROLE_MATRIX = {
  orders: {
    manager: "choose",
    supervisor: "choose",
    kitchen: "choose",
    cashier: "choose",
    captain: "choose",
    accountant: "none"
  },
  aggregator: {
    manager: "none",
    supervisor: "none",
    kitchen: "none",
    cashier: "none",
    captain: "none",
    accountant: "none"
  },
  menu: {
    manager: "full",
    supervisor: "choose",
    kitchen: "none",
    cashier: "choose",
    captain: "choose",
    accountant: "none"
  },
  inventory: {
    manager: "full",
    supervisor: "none",
    kitchen: "none",
    cashier: "full",
    captain: "none",
    accountant: "none"
  },
  reports: {
    manager: "choose",
    supervisor: "none",
    kitchen: "none",
    cashier: "none",
    captain: "none",
    accountant: "choose"
  },
  cash: {
    manager: "full",
    supervisor: "full",
    kitchen: "none",
    cashier: "choose",
    captain: "none",
    accountant: "choose"
  },
  guests: {
    manager: "full",
    supervisor: "choose",
    kitchen: "none",
    cashier: "choose",
    captain: "choose",
    accountant: "none"
  },
  marketing: {
    manager: "full",
    supervisor: "none",
    kitchen: "none",
    cashier: "choose",
    captain: "none",
    accountant: "none"
  },
  team: {
    manager: "choose",
    supervisor: "none",
    kitchen: "none",
    cashier: "none",
    captain: "none",
    accountant: "none"
  },
  hr: {
    manager: "full",
    supervisor: "none",
    kitchen: "none",
    cashier: "none",
    captain: "none",
    accountant: "none"
  },
  bills: {
    manager: "full",
    supervisor: "none",
    kitchen: "none",
    cashier: "none",
    captain: "none",
    accountant: "none"
  },
  settings: {
    manager: "full",
    supervisor: "none",
    kitchen: "none",
    cashier: "none",
    captain: "none",
    accountant: "none"
  },
  ops: {
    manager: "full",
    supervisor: "full",
    kitchen: "full",
    cashier: "full",
    captain: "full",
    accountant: "full"
  }
};

/** The same, one level down: what each role can reach FEATURE by feature. */
export const FEATURE_MATRIX = {
  orders: {
    orders: {
      manager: "full",
      supervisor: "full",
      kitchen: "full",
      cashier: "full",
      captain: "full",
      accountant: "none"
    },
    tables: {
      manager: "full",
      supervisor: "full",
      kitchen: "none",
      cashier: "full",
      captain: "full",
      accountant: "none"
    },
    sessions: {
      manager: "full",
      supervisor: "full",
      kitchen: "none",
      cashier: "none",
      captain: "full",
      accountant: "none"
    },
    "merged-tables": {
      manager: "full",
      supervisor: "choose",
      kitchen: "none",
      cashier: "choose",
      captain: "choose",
      accountant: "none"
    },
    "seating-suggestions": {
      manager: "choose",
      supervisor: "choose",
      kitchen: "none",
      cashier: "none",
      captain: "choose",
      accountant: "none"
    },
    "bill-requests": {
      manager: "full",
      supervisor: "full",
      kitchen: "none",
      cashier: "full",
      captain: "full",
      accountant: "none"
    },
    "room-service": {
      manager: "full",
      supervisor: "none",
      kitchen: "none",
      cashier: "none",
      captain: "full",
      accountant: "none"
    },
    waitlist: {
      manager: "full",
      supervisor: "full",
      kitchen: "none",
      cashier: "none",
      captain: "full",
      accountant: "none"
    },
    "lucky-bill": {
      manager: "choose",
      supervisor: "choose",
      kitchen: "none",
      cashier: "choose",
      captain: "choose",
      accountant: "none"
    },
    offline: {
      manager: "full",
      supervisor: "full",
      kitchen: "none",
      cashier: "none",
      captain: "full",
      accountant: "none"
    }
  },
  aggregator: {
    aggregator: {
      manager: "none",
      supervisor: "none",
      kitchen: "none",
      cashier: "none",
      captain: "none",
      accountant: "none"
    }
  },
  menu: {
    menu: {
      manager: "full",
      supervisor: "choose",
      kitchen: "none",
      cashier: "choose",
      captain: "choose",
      accountant: "none"
    },
    items: {
      manager: "none",
      supervisor: "none",
      kitchen: "none",
      cashier: "none",
      captain: "none",
      accountant: "none"
    },
    categories: {
      manager: "none",
      supervisor: "none",
      kitchen: "none",
      cashier: "none",
      captain: "none",
      accountant: "none"
    },
    offers: {
      manager: "full",
      supervisor: "choose",
      kitchen: "none",
      cashier: "none",
      captain: "choose",
      accountant: "none"
    },
    banners: {
      manager: "full",
      supervisor: "none",
      kitchen: "none",
      cashier: "none",
      captain: "none",
      accountant: "none"
    }
  },
  inventory: {
    inventory: {
      manager: "full",
      supervisor: "none",
      kitchen: "none",
      cashier: "full",
      captain: "none",
      accountant: "none"
    }
  },
  reports: {
    reports: {
      manager: "choose",
      supervisor: "none",
      kitchen: "none",
      cashier: "none",
      captain: "none",
      accountant: "full"
    },
    analytics: {
      manager: "none",
      supervisor: "none",
      kitchen: "none",
      cashier: "none",
      captain: "none",
      accountant: "none"
    },
    brain: {
      manager: "full",
      supervisor: "none",
      kitchen: "none",
      cashier: "none",
      captain: "none",
      accountant: "none"
    }
  },
  cash: {
    expenses: {
      manager: "full",
      supervisor: "full",
      kitchen: "none",
      cashier: "full",
      captain: "none",
      accountant: "full"
    },
    shifts: {
      manager: "full",
      supervisor: "full",
      kitchen: "none",
      cashier: "choose",
      captain: "none",
      accountant: "choose"
    }
  },
  guests: {
    customers: {
      manager: "full",
      supervisor: "choose",
      kitchen: "none",
      cashier: "choose",
      captain: "choose",
      accountant: "none"
    },
    reviews: {
      manager: "full",
      supervisor: "none",
      kitchen: "none",
      cashier: "none",
      captain: "none",
      accountant: "none"
    },
    complaints: {
      manager: "full",
      supervisor: "none",
      kitchen: "none",
      cashier: "none",
      captain: "none",
      accountant: "none"
    },
    whatsapp: {
      manager: "none",
      supervisor: "none",
      kitchen: "none",
      cashier: "none",
      captain: "none",
      accountant: "none"
    },
    riders: {
      manager: "full",
      supervisor: "choose",
      kitchen: "none",
      cashier: "none",
      captain: "choose",
      accountant: "none"
    }
  },
  marketing: {
    home: {
      manager: "full",
      supervisor: "none",
      kitchen: "none",
      cashier: "none",
      captain: "none",
      accountant: "none"
    },
    reviews: {
      manager: "full",
      supervisor: "none",
      kitchen: "none",
      cashier: "none",
      captain: "none",
      accountant: "none"
    },
    campaigns: {
      manager: "full",
      supervisor: "none",
      kitchen: "none",
      cashier: "none",
      captain: "none",
      accountant: "none"
    },
    content: {
      manager: "full",
      supervisor: "none",
      kitchen: "none",
      cashier: "none",
      captain: "none",
      accountant: "none"
    },
    events: {
      manager: "full",
      supervisor: "none",
      kitchen: "none",
      cashier: "none",
      captain: "none",
      accountant: "none"
    },
    leads: {
      manager: "full",
      supervisor: "none",
      kitchen: "none",
      cashier: "none",
      captain: "none",
      accountant: "none"
    },
    redeem: {
      manager: "full",
      supervisor: "none",
      kitchen: "none",
      cashier: "full",
      captain: "none",
      accountant: "none"
    },
    google: {
      manager: "full",
      supervisor: "none",
      kitchen: "none",
      cashier: "none",
      captain: "none",
      accountant: "none"
    },
    settings: {
      manager: "full",
      supervisor: "none",
      kitchen: "none",
      cashier: "none",
      captain: "none",
      accountant: "none"
    }
  },
  team: {
    staff: {
      manager: "full",
      supervisor: "none",
      kitchen: "none",
      cashier: "none",
      captain: "none",
      accountant: "none"
    },
    "custom-roles": {
      manager: "choose",
      supervisor: "none",
      kitchen: "none",
      cashier: "none",
      captain: "none",
      accountant: "none"
    }
  },
  hr: {
    hr: {
      manager: "full",
      supervisor: "none",
      kitchen: "none",
      cashier: "none",
      captain: "none",
      accountant: "none"
    }
  },
  bills: {
    bills: {
      manager: "full",
      supervisor: "none",
      kitchen: "none",
      cashier: "none",
      captain: "none",
      accountant: "none"
    }
  },
  settings: {
    settings: {
      manager: "none",
      supervisor: "none",
      kitchen: "none",
      cashier: "none",
      captain: "none",
      accountant: "none"
    },
    payments: {
      manager: "none",
      supervisor: "none",
      kitchen: "none",
      cashier: "none",
      captain: "none",
      accountant: "none"
    },
    printers: {
      manager: "none",
      supervisor: "none",
      kitchen: "none",
      cashier: "none",
      captain: "none",
      accountant: "none"
    },
    data: {
      manager: "none",
      supervisor: "none",
      kitchen: "none",
      cashier: "none",
      captain: "none",
      accountant: "none"
    },
    "kiosk-settings": {
      manager: "none",
      supervisor: "none",
      kitchen: "none",
      cashier: "none",
      captain: "none",
      accountant: "none"
    },
    support: {
      manager: "full",
      supervisor: "none",
      kitchen: "none",
      cashier: "none",
      captain: "none",
      accountant: "none"
    }
  },
  ops: {
    ops: {
      manager: "full",
      supervisor: "full",
      kitchen: "full",
      cashier: "full",
      captain: "full",
      accountant: "full"
    }
  }
};

/**
 * The permission keys a member of this role effectively holds today.
 *
 * Whole-module key when the role reaches every feature in it; otherwise the
 * individual feature keys. A feature key cannot over-grant for a built-in role:
 * permissions only RESTRICT, so the role's own gate still refuses any write it
 * never allowed.
 */
export function permissionsForRole(role) {
  const out = [];
  for (const [modKey, byFeature] of Object.entries(FEATURE_MATRIX)) {
    // An unknown role has no entry at all — treat that as 'none', or it reads
    // as "reaches everything" and the panel would grant a stranger the lot.
    const levels = Object.entries(byFeature).map(([f, byRole]) => [f, byRole[role] || 'none']);
    const reachable = levels.filter(([, l]) => l !== 'none');
    if (!reachable.length) continue;
    if (ROLE_MATRIX[modKey][role] === 'full') out.push(modKey);
    else for (const [f] of reachable) out.push(`${modKey}:${f}`);
  }
  return out;
}
