import { savedSnapshotCase } from './saved-snapshot-cases.mjs';

savedSnapshotCase('newer read', { nextModel: true });
savedSnapshotCase('manual save', { nextModel: true });
savedSnapshotCase('manual delete', { nextModel: true });
savedSnapshotCase('manual create');
