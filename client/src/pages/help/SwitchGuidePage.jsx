import { useParams, Link } from 'react-router-dom';

const GUIDES = {
  petpooja: {
    title: 'Switching from Petpooja',
    intro: 'Bring your menu from Petpooja into RestroBomb in a few steps.',
    exportSteps: [
      'In Petpooja, go to Menu or Reports and look for an option to export your menu or item list.',
      'Choose CSV or Excel export if available. If you only see a report, export it and save as CSV.',
      'Ensure the file has columns for item name, category, price, and veg/non-veg (or we can map common column names).',
    ],
    restrobombSteps: [
      'In RestroBomb, go to Menu.',
      'Download our CSV template, or use your Petpooja export if the columns match (name, category, price, isVeg).',
      'Import CSV and choose Merge (to add to existing items) or Replace (to replace the whole menu).',
      'Review and edit any items as needed.',
    ],
  },
  posist: {
    title: 'Switching from POSist',
    intro: 'Move your menu from POSist to RestroBomb using CSV export and import.',
    exportSteps: [
      'In POSist, go to Menu management or Reports and find the option to export menu items or product list.',
      'Export as CSV or Excel. POSist may offer this under Settings, Menu, or Reports.',
      'Ensure the export includes item name, category, price, and veg/non-veg where applicable.',
    ],
    restrobombSteps: [
      'In RestroBomb, go to Menu.',
      'Download our CSV template, or use your POSist export after aligning column names (name, category, price, isVeg).',
      'Import CSV and choose Merge or Replace.',
      'Review and edit items as needed.',
    ],
  },
  zomato: {
    title: 'Switching from Zomato',
    intro: 'Zomato doesn’t offer a direct menu CSV export. Here’s how to get your menu into RestroBomb.',
    exportSteps: [
      'Zomato does not provide a direct CSV download of your menu.',
      'You can use our CSV template and fill it from your Zomato listing manually, or use any tool that exports your Zomato menu to CSV.',
    ],
    restrobombSteps: [
      'In RestroBomb, go to Menu.',
      'Try Sync from Zomato if your restaurant is linked and the feature is enabled.',
      'Otherwise, download our CSV template and add your items (name, category, price, veg/non-veg), then Import CSV.',
      'Review and edit items as needed.',
    ],
  },
  excel: {
    title: 'Import from Excel or Google Sheets',
    intro: 'Bring your menu from a spreadsheet into RestroBomb.',
    exportSteps: [
      'In Excel or Google Sheets, ensure you have columns such as: name, category, price, and veg/non-veg (e.g. yes/no).',
      'Save or export as CSV (File → Save As / Download as CSV).',
    ],
    restrobombSteps: [
      'In RestroBomb, go to Menu.',
      'Download our CSV template to see the exact column names we expect (e.g. name, category, price, isVeg).',
      'Match your spreadsheet columns to our template, or rename columns to match.',
      'Import CSV and choose Merge or Replace, then review items.',
    ],
  },
};

export default function SwitchGuidePage() {
  const { slug } = useParams();
  const key = slug === 'import-from-excel' ? 'excel' : slug?.replace('switch-from-', '') || '';
  const guide = GUIDES[key];

  if (!guide) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-8">
        <p className="text-gray-600">Guide not found.</p>
        <Link to="/menu" className="mt-4 inline-block text-primary-600 hover:underline">Back to Menu</Link>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl px-4 py-8">
      <h1 className="mb-2 text-2xl font-semibold text-gray-900">{guide.title}</h1>
      <p className="mb-6 text-gray-600">{guide.intro}</p>

      <section className="mb-8">
        <h2 className="mb-3 text-lg font-medium text-gray-900">Export from your current system</h2>
        <ol className="list-decimal space-y-2 pl-5 text-gray-700">
          {guide.exportSteps.map((step, i) => (
            <li key={i}>{step}</li>
          ))}
        </ol>
      </section>

      <section className="mb-8">
        <h2 className="mb-3 text-lg font-medium text-gray-900">Import into RestroBomb</h2>
        <ol className="list-decimal space-y-2 pl-5 text-gray-700">
          {guide.restrobombSteps.map((step, i) => (
            <li key={i}>{step}</li>
          ))}
        </ol>
      </section>

      <div className="flex flex-wrap gap-3">
        <Link
          to="/menu"
          className="inline-flex items-center rounded-lg bg-primary-600 px-4 py-2 text-sm font-medium text-white hover:bg-primary-700"
        >
          Go to Menu
        </Link>
        <Link to="/menu" className="inline-flex items-center rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50">
          Back to Menu
        </Link>
      </div>
    </div>
  );
}
