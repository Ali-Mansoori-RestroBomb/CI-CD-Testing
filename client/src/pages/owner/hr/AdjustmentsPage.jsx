import PageHeader from '../../../components/ui/PageHeader.jsx';

// task-6: placeholder so the lazy route resolves and the app builds.
// Task 7 replaces this wholesale with the actual adjustments UI (record,
// approve/reject/void, mark-paid) wired to the six calls in api/hr.js.
export default function AdjustmentsPage() {
  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader
        title="Adjustments"
        description="Advances, deductions and incentives — recorded here, approved by the owner."
      />
    </div>
  );
}
