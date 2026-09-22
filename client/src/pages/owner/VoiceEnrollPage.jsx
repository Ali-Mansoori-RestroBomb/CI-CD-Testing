import PageHeader from '../../components/ui/PageHeader.jsx';
import VoiceEnrollPanel from '../../components/sling/VoiceEnrollPanel.jsx';
import VoiceOutputChoice from '../../components/sling/VoiceOutputChoice.jsx';
import { inChotuApp, checkInAnotherPerson, openPhoneSettings } from '../../services/chotuNative.js';
import { useRestaurant } from '../../context/RestaurantContext.jsx';

/**
 * Where a staff member records their own voiceprint.
 *
 * It has its own page, reachable by every role, because the enrolment panel used
 * to live inside owner Settings — which a chef cannot open. A biometric only one
 * person can enrol into protects only that person, while the whole point of the
 * L2 gate is telling each staff member apart from the strangers around them.
 */
export default function VoiceEnrollPage() {
  const restaurant = useRestaurant();
  const on = !!restaurant?.flags?.posVoiceBiometric;
  const spine = !!restaurant?.flags?.posVoiceSpine;

  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader
        title="Chotu voice"
        description="Where Chotu speaks to you, and your own voiceprint so Chotu obeys you and not the people around you."
      />
      {spine && <VoiceOutputChoice />}
      {spine && inChotuApp() && (
        <section className="mb-6 rounded-lg border border-gray-200 bg-white p-4">
          <h2 className="text-base font-semibold text-gray-900">This phone</h2>
          <p className="mt-1 text-sm text-gray-600">
            Several people can use one phone. Each person logs in once; Chotu speaks to
            each by name and tells your voices apart.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => checkInAnotherPerson()}
              className="rounded-lg border border-orange-500 px-3 py-2 text-sm font-medium text-orange-700 hover:bg-orange-50"
            >
              Check in another person
            </button>
            <button
              type="button"
              onClick={() => openPhoneSettings()}
              className="rounded-lg border border-gray-300 px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
            >
              People on this phone
            </button>
          </div>
        </section>
      )}
      {on ? (
        <VoiceEnrollPanel />
      ) : (
        <p className="rounded-lg border border-gray-200 bg-white p-4 text-sm text-gray-600">
          Voice unlock is off for this outlet. Ask your owner to turn it on in
          Settings → Fast POS.
        </p>
      )}
    </div>
  );
}
