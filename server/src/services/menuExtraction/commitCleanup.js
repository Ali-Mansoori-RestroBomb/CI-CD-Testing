// Undo a half-finished commit: delete the items it created, fail its ConnectImport,
// and put the job back in review. Items it UPDATED keep their origin and are left as-is
// (accepted residual). Conditional on status 'committing' so a finished job is never touched.
import MenuExtraction from '../../models/MenuExtraction.js';
import MenuItem from '../../models/MenuItem.js';
import ConnectImport from '../../models/ConnectImport.js';

export async function discardPartialCommit(job) {
  const importId = job.commit?.connectImportId;
  if (importId) {
    await MenuItem.deleteMany({ restaurantId: job.restaurantId, 'dataOrigin.importId': importId });
    await ConnectImport.updateOne({ _id: importId }, { $set: { status: 'failed', completedAt: new Date() } });
  }
  await MenuExtraction.updateOne(
    { _id: job._id, status: 'committing' },
    { $set: { status: 'review' }, $unset: { 'commit.connectImportId': '' } }
  );
}
