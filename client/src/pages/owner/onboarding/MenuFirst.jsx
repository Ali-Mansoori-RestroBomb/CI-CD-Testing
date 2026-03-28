import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import axios from '../../../api/axiosInstance.js';
import MenuImportFile from './MenuImportFile.jsx';
import MenuQuickAdd from './MenuQuickAdd.jsx';
import MenuTemplate from './MenuTemplate.jsx';

const PATHS = [
  { id: 'file', emoji: '📄', label: 'I have a file', desc: 'CSV or Excel from POS / spreadsheet' },
  { id: 'type', emoji: '✏️', label: "I'll type it in", desc: 'Quick-add, one item at a time' },
  { id: 'template', emoji: '📋', label: 'Start with a template', desc: 'Pick a ready-made menu, adjust prices' },
  { id: 'skip', emoji: '⏭️', label: 'Skip for now', desc: "I'll add the menu later" },
];

export default function MenuFirst() {
  const navigate = useNavigate();
  const [selectedPath, setSelectedPath] = useState(null);
  const [skipError, setSkipError] = useState('');

  const handleSkip = async () => {
    setSkipError('');
    try {
      await axios.patch('/restaurants/me/onboarding', {
        phase: 'launchpad',
        completedStep: 'menu',
      });
      navigate('/launchpad', { replace: true });
    } catch (err) {
      setSkipError(err.response?.data?.error || 'Could not save progress. Please try again.');
    }
  };

  const handleMenuDone = async () => {
    try {
      await axios.patch('/restaurants/me/onboarding', {
        phase: 'launchpad',
        completedStep: 'menu',
      });
    } catch {
      // Continue even if tracking fails
    }
    navigate('/launchpad', { replace: true });
  };

  if (selectedPath === 'file') {
    return <MenuImportFile onDone={handleMenuDone} onBack={() => setSelectedPath(null)} />;
  }
  if (selectedPath === 'type') {
    return <MenuQuickAdd onDone={handleMenuDone} onBack={() => setSelectedPath(null)} />;
  }
  if (selectedPath === 'template') {
    return <MenuTemplate onDone={handleMenuDone} onBack={() => setSelectedPath(null)} />;
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-gray-50 px-4 py-12">
      <div className="w-full max-w-md">
        <div className="mb-8">
          <p className="text-sm font-medium text-primary-600">Step 2 of 3</p>
          <h1 className="mt-1 text-2xl font-bold text-gray-900">How do you want to add your menu?</h1>
        </div>

        {skipError && (
          <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{skipError}</div>
        )}

        <div className="space-y-3">
          {PATHS.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => (p.id === 'skip' ? handleSkip() : setSelectedPath(p.id))}
              className="flex w-full items-start gap-4 rounded-2xl border border-gray-200 bg-white p-4 text-left transition hover:border-gray-300 hover:shadow-sm active:scale-[0.99]"
            >
              <span className="mt-0.5 text-2xl">{p.emoji}</span>
              <div>
                <p className="text-sm font-semibold text-gray-900">{p.label}</p>
                <p className="mt-0.5 text-sm text-gray-500">{p.desc}</p>
              </div>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
