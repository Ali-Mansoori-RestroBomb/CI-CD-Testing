import PageHeader from '../../components/ui/PageHeader.jsx';
import VoiceEnrollPanel from '../../components/sling/VoiceEnrollPanel.jsx';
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

  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader
        title="Voice unlock"
        description="Record your own voice so Chotu obeys you and not the people around you."
      />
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
