import { buildSchema, type GraphQLObjectType } from 'graphql';
import { beforeEach, describe, expect, it } from 'vitest';
import { typeDefs } from '../src/schema/typeDefs';
import { buildTestApp, type Gql } from './fakes';

/**
 * FR-8.4: a user can't read or change another farm's (or another owner's) data
 * through any query or mutation.
 */

// Operations that read no user data, so anyone may call them (A15).
const PUBLIC = ['forecast', 'me', 'signUp', 'logIn', 'logOut', 'startDemo'];
// Scoped to the signed-in user's own email rather than a farm; covered in sharing.integration.test.ts
const OWN_INVITES = ['myInvites', 'acceptInvite', 'declineInvite'];

/** A tiny PDF, base64 */
const DOC = Buffer.from('%PDF-1.7').toString('base64');

const TREATMENT_FIELDS = `
  groupId: $groupId, date: "2026-06-01", productName: "X", animalsTreated: 1,
  administeredBy: "Bob", meatWithdrawalDays: 0
`;

interface AnnsData {
  taskId: string;
  farmId: string;
  fieldId: string;
  otherFieldId: string;
  groupId: string;
  animalId: string;
  logId: string;
  treatmentId: string;
  observationId: string;
  inviteId: string;
  userId: string;
  registerEventId: string;
  medicineId: string;
  contactId: string;
  personalContactId: string;
  taggedId: string;
  documentId: string;
  petDocumentId: string;
  cameraId: string;
}

interface BobsData {
  farmId: string;
  groupId: string;
}

type Attempt = (bob: Gql, ann: AnnsData, bobs: BobsData) => Promise<void>;

const code = (res: { errors?: Array<{ extensions?: { code?: string } }> }) =>
  res.errors?.[0]?.extensions?.code;

// Every protected operation, with what happens when Bob aims it at Ann's data.
const CROSS_USER: Record<string, Attempt> = {
  farms: async (bob, _ann, bobs) => {
    // Only Bob's own farm, never Ann's
    expect((await bob(`query { farms { id } }`)).data).toEqual({ farms: [{ id: bobs.farmId }] });
  },
  farm: async (bob, ann) => {
    const res = await bob(`query ($id: ID!) { farm(id: $id) { id } }`, { id: ann.farmId });
    expect(res.data).toEqual({ farm: null });
  },
  animals: async (bob) => {
    expect((await bob(`query { animals { id } }`)).data).toEqual({ animals: [] });
  },
  animal: async (bob, ann) => {
    const res = await bob(`query ($id: ID!) { animal(id: $id) { id } }`, { id: ann.animalId });
    expect(res.data).toEqual({ animal: null });
  },
  // Creating your own records is allowed; the snapshot check below proves Ann's are untouched.
  createAnimal: async (bob) => {
    const res = await bob(
      `mutation { createAnimal(name: "Rex", species: "dog", category: PET) { id } }`,
    );
    expect(res.errors).toBeUndefined();
  },
  createFarm: async (bob) => {
    const res = await bob(
      `mutation { createFarm(input: { name: "Bob's other farm", postcode: "UB8 3PH" }) { id } }`,
    );
    expect(res.errors).toBeUndefined();
  },
  addLogEntry: async (bob, ann) => {
    const res = await bob(
      `mutation ($id: ID!) { addLogEntry(animalId: $id, date: "2026-06-01", type: "Tick check") { id } }`,
      { id: ann.animalId },
    );
    expect(code(res)).toBe('NOT_FOUND');
  },
  deleteLogEntry: async (bob, ann) => {
    const res = await bob(`mutation ($id: ID!) { deleteLogEntry(id: $id) }`, { id: ann.logId });
    expect(res.data).toEqual({ deleteLogEntry: false });
  },
  inviteMember: async (bob, ann) => {
    const res = await bob(
      `mutation ($id: ID!) { inviteMember(farmId: $id, email: "bob2@example.com", role: OWNER) { id } }`,
      { id: ann.farmId },
    );
    expect(code(res)).toBe('NOT_FOUND');
  },
  cancelInvite: async (bob, ann) => {
    const res = await bob(`mutation ($id: ID!) { cancelInvite(id: $id) }`, { id: ann.inviteId });
    expect(res.data).toEqual({ cancelInvite: false });
  },
  setMemberRole: async (bob, ann) => {
    const res = await bob(
      `mutation ($farmId: ID!, $userId: ID!) { setMemberRole(farmId: $farmId, userId: $userId, role: VIEWER) }`,
      { farmId: ann.farmId, userId: ann.userId },
    );
    expect(code(res)).toBe('NOT_FOUND');
  },
  removeMember: async (bob, ann) => {
    const res = await bob(
      `mutation ($farmId: ID!, $userId: ID!) { removeMember(farmId: $farmId, userId: $userId) }`,
      { farmId: ann.farmId, userId: ann.userId },
    );
    expect(code(res)).toBe('NOT_FOUND');
  },
  updateFarm: async (bob, ann) => {
    const res = await bob(
      `mutation ($id: ID!) { updateFarm(id: $id, input: { name: "Mine" }) { id } }`,
      { id: ann.farmId },
    );
    expect(code(res)).toBe('NOT_FOUND');
  },
  deleteFarm: async (bob, ann) => {
    const res = await bob(
      `mutation ($id: ID!) { deleteFarm(id: $id, confirmName: "Ann's farm") }`,
      { id: ann.farmId },
    );
    expect(code(res)).toBe('NOT_FOUND');
  },
  updateField: async (bob, ann) => {
    const res = await bob(
      `mutation ($id: ID!) { updateField(id: $id, input: { name: "Mine" }) { id } }`,
      { id: ann.fieldId },
    );
    expect(code(res)).toBe('NOT_FOUND');
  },
  setFieldArchived: async (bob, ann) => {
    const res = await bob(
      `mutation ($id: ID!) { setFieldArchived(id: $id, archived: true) { id } }`,
      { id: ann.otherFieldId },
    );
    expect(code(res)).toBe('NOT_FOUND');
  },
  archiveLivestockGroup: async (bob, ann) => {
    const res = await bob(
      `mutation ($id: ID!) {
        archiveLivestockGroup(id: $id, input: { archivedOn: "2026-06-01", reason: "x" }) { id }
      }`,
      { id: ann.groupId },
    );
    expect(code(res)).toBe('NOT_FOUND');
  },
  restoreLivestockGroup: async (bob, ann) => {
    const res = await bob(`mutation ($id: ID!) { restoreLivestockGroup(id: $id) { id } }`, {
      id: ann.groupId,
    });
    expect(code(res)).toBe('NOT_FOUND');
  },
  updateTask: async (bob, ann) => {
    const res = await bob(
      `mutation ($id: ID!) { updateTask(id: $id, input: { title: "Mine" }) { id } }`,
      { id: ann.taskId },
    );
    expect(code(res)).toBe('NOT_FOUND');
  },
  deleteTask: async (bob, ann) => {
    const res = await bob(`mutation ($id: ID!) { deleteTask(id: $id) }`, { id: ann.taskId });
    expect(res.data).toEqual({ deleteTask: false });
  },
  correctTreatment: async (bob, ann) => {
    const res = await bob(
      `mutation ($id: ID!) {
        correctTreatment(id: $id, input: { batchNumber: "X" }, reason: "Mine") { id }
      }`,
      { id: ann.treatmentId },
    );
    expect(code(res)).toBe('NOT_FOUND');
  },
  voidTreatment: async (bob, ann) => {
    const res = await bob(`mutation ($id: ID!) { voidTreatment(id: $id, reason: "x") { id } }`, {
      id: ann.treatmentId,
    });
    expect(code(res)).toBe('NOT_FOUND');
  },
  correctObservation: async (bob, ann) => {
    const res = await bob(
      `mutation ($id: ID!) {
        correctObservation(id: $id, input: { note: "X" }, reason: "Mine") { id }
      }`,
      { id: ann.observationId },
    );
    expect(code(res)).toBe('NOT_FOUND');
  },
  voidObservation: async (bob, ann) => {
    const res = await bob(`mutation ($id: ID!) { voidObservation(id: $id, reason: "x") { id } }`, {
      id: ann.observationId,
    });
    expect(code(res)).toBe('NOT_FOUND');
  },
  updateLogEntry: async (bob, ann) => {
    const res = await bob(
      `mutation ($id: ID!) { updateLogEntry(id: $id, input: { type: "Mine" }) { id } }`,
      { id: ann.logId },
    );
    expect(code(res)).toBe('NOT_FOUND');
  },
  updateAnimal: async (bob, ann) => {
    const res = await bob(
      `mutation ($id: ID!) { updateAnimal(id: $id, input: { name: "Mine" }) { id } }`,
      { id: ann.animalId },
    );
    expect(code(res)).toBe('NOT_FOUND');
  },
  deleteAnimal: async (bob, ann) => {
    const res = await bob(`mutation ($id: ID!) { deleteAnimal(id: $id) }`, { id: ann.animalId });
    expect(res.data).toEqual({ deleteAnimal: false });
  },
  createField: async (bob, ann) => {
    const res = await bob(
      `mutation ($farmId: ID!) { createField(input: { farmId: $farmId, name: "Sneaky" }) { id } }`,
      { farmId: ann.farmId },
    );
    expect(code(res)).toBe('NOT_FOUND');
  },
  createLivestockGroup: async (bob, ann, bobs) => {
    const create = `mutation ($farmId: ID!, $fieldId: ID) {
      createLivestockGroup(input: {
        farmId: $farmId, name: "Sneaky", species: SHEEP, livestockClass: EWES, headCount: 1,
        currentFieldId: $fieldId
      }) { id }
    }`;
    // On Ann's farm
    expect(code(await bob(create, { farmId: ann.farmId }))).toBe('NOT_FOUND');
    // On Bob's farm, but in Ann's field
    expect(code(await bob(create, { farmId: bobs.farmId, fieldId: ann.fieldId }))).toBe(
      'NOT_FOUND',
    );
  },
  updateLivestockGroup: async (bob, ann) => {
    const res = await bob(
      `mutation ($id: ID!) { updateLivestockGroup(id: $id, input: { headCount: 1 }) { id } }`,
      { id: ann.groupId },
    );
    expect(code(res)).toBe('NOT_FOUND');
  },
  livestockGroup: async (bob, ann) => {
    const res = await bob(`query ($id: ID!) { livestockGroup(id: $id) { id } }`, {
      id: ann.groupId,
    });
    expect(res.data).toEqual({ livestockGroup: null });
  },
  treatments: async (bob, ann) => {
    const res = await bob(
      `query ($farmId: ID!) { treatments(farmId: $farmId, from: "2026-01-01", to: "2026-12-31") { id } }`,
      { farmId: ann.farmId },
    );
    expect(code(res)).toBe('NOT_FOUND');
  },
  recordTreatment: async (bob, ann) => {
    const res = await bob(
      `mutation ($groupId: ID!) { recordTreatment(input: { ${TREATMENT_FIELDS} }) { id } }`,
      { groupId: ann.groupId },
    );
    expect(code(res)).toBe('NOT_FOUND');
  },
  recordObservation: async (bob, ann) => {
    const res = await bob(
      `mutation ($groupId: ID!) {
        recordObservation(input: { groupId: $groupId, date: "2026-06-01", type: "Check" }) { id }
      }`,
      { groupId: ann.groupId },
    );
    expect(code(res)).toBe('NOT_FOUND');
  },
  briefing: async (bob, ann) => {
    const res = await bob(`query ($farmId: ID!) { briefing(farmId: $farmId) { date } }`, {
      farmId: ann.farmId,
    });
    expect(res.data).toEqual({ briefing: null });
  },
  refreshBriefing: async (bob, ann) => {
    const res = await bob(`mutation ($farmId: ID!) { refreshBriefing(farmId: $farmId) { date } }`, {
      farmId: ann.farmId,
    });
    expect(code(res)).toBe('NOT_FOUND');
  },
  tasks: async (bob, ann) => {
    const res = await bob(`query ($farmId: ID!) { tasks(farmId: $farmId) { id } }`, {
      farmId: ann.farmId,
    });
    expect(code(res)).toBe('NOT_FOUND');
  },
  createTask: async (bob, ann) => {
    const res = await bob(
      `mutation ($groupId: ID!) {
        createTask(input: { groupId: $groupId, title: "Sneaky", dueDate: "2026-06-01" }) { id }
      }`,
      { groupId: ann.groupId },
    );
    expect(code(res)).toBe('NOT_FOUND');
    const farmWide = await bob(
      `mutation ($farmId: ID!) {
        createTask(input: { farmId: $farmId, title: "Sneaky", dueDate: "2026-06-01" }) { id }
      }`,
      { farmId: ann.farmId },
    );
    expect(code(farmWide)).toBe('NOT_FOUND');
  },
  setTaskDone: async (bob, ann) => {
    const res = await bob(`mutation ($id: ID!) { setTaskDone(id: $id, done: true) { id } }`, {
      id: ann.taskId,
    });
    expect(code(res)).toBe('NOT_FOUND');
  },
  briefingPreferences: async (bob, ann) => {
    const res = await bob(
      `query ($farmId: ID!) { briefingPreferences(farmId: $farmId) { sendAt } }`,
      { farmId: ann.farmId },
    );
    expect(code(res)).toBe('NOT_FOUND');
  },
  setBriefingPreferences: async (bob, ann) => {
    const res = await bob(
      `mutation ($farmId: ID!) {
        setBriefingPreferences(farmId: $farmId, input: {
          emailEnabled: false, sendAt: "05:00", alwaysSend: true
        }) { sendAt }
      }`,
      { farmId: ann.farmId },
    );
    expect(code(res)).toBe('NOT_FOUND');
  },
  moveLivestockGroup: async (bob, ann, bobs) => {
    const move = `mutation ($groupId: ID!, $fieldId: ID!) {
      moveLivestockGroup(input: { groupId: $groupId, toFieldId: $fieldId, movedOn: "2026-06-01" }) { id }
    }`;
    // Ann's group
    expect(code(await bob(move, { groupId: ann.groupId, fieldId: ann.otherFieldId }))).toBe(
      'NOT_FOUND',
    );
    // Bob's group into Ann's field
    expect(code(await bob(move, { groupId: bobs.groupId, fieldId: ann.fieldId }))).toBe(
      'NOT_FOUND',
    );
  },
  // v3: holding register, medicine cabinet and demo farm
  holdingRegister: async (bob, ann) => {
    const res = await bob(`query ($id: ID!) { holdingRegister(farmId: $id) { headCountAfter } }`, {
      id: ann.farmId,
    });
    expect(code(res)).toBe('NOT_FOUND');
  },
  registerEvents: async (bob, ann) => {
    const res = await bob(`query ($id: ID!) { registerEvents(farmId: $id) { id } }`, {
      id: ann.farmId,
    });
    expect(code(res)).toBe('NOT_FOUND');
  },
  medicines: async (bob, ann) => {
    const res = await bob(`query ($id: ID!) { medicines(farmId: $id) { id } }`, { id: ann.farmId });
    expect(code(res)).toBe('NOT_FOUND');
  },
  silagePlan: async (bob, ann) => {
    const res = await bob(
      `query ($id: ID!) {
        silagePlan(
          farmId: $id
          input: { crop: CLAMP, swath: SPREAD, startingDryMatterPct: 18, freshYieldTPerHa: 25 }
        ) { maxWiltHours }
      }`,
      { id: ann.farmId },
    );
    expect(code(res)).toBe('NOT_FOUND');
  },
  recordRegisterEvent: async (bob, ann) => {
    const res = await bob(
      `mutation ($groupId: ID!) {
        recordRegisterEvent(input: { groupId: $groupId, kind: DEATH, date: "2026-06-01", count: 1 }) { id }
      }`,
      { groupId: ann.groupId },
    );
    expect(code(res)).toBe('NOT_FOUND');
  },
  voidRegisterEvent: async (bob, ann) => {
    const res = await bob(
      `mutation ($id: ID!) { voidRegisterEvent(id: $id, reason: "Mine") { id } }`,
      { id: ann.registerEventId },
    );
    expect(code(res)).toBe('NOT_FOUND');
  },
  addMedicine: async (bob, ann) => {
    const res = await bob(
      `mutation ($id: ID!) { addMedicine(farmId: $id, input: { productName: "X" }) { id } }`,
      { id: ann.farmId },
    );
    expect(code(res)).toBe('NOT_FOUND');
  },
  updateMedicine: async (bob, ann) => {
    const res = await bob(
      `mutation ($id: ID!) { updateMedicine(id: $id, input: { productName: "Mine" }) { id } }`,
      { id: ann.medicineId },
    );
    expect(code(res)).toBe('NOT_FOUND');
  },
  deleteMedicine: async (bob, ann) => {
    const res = await bob(`mutation ($id: ID!) { deleteMedicine(id: $id) }`, {
      id: ann.medicineId,
    });
    expect(code(res)).toBe('NOT_FOUND');
  },
  contacts: async (bob, ann) => {
    const res = await bob(`query ($id: ID) { contacts(farmId: $id) { id } }`, { id: ann.farmId });
    expect(code(res)).toBe('NOT_FOUND');
    expect((await bob(`query { contacts { id } }`)).data).toEqual({ contacts: [] });
  },
  emergencyContacts: async (bob) => {
    expect((await bob(`query { emergencyContacts { id } }`)).data).toEqual({
      emergencyContacts: [],
    });
  },
  addContact: async (bob, ann) => {
    const res = await bob(
      `mutation ($id: ID!) { addContact(input: { farmId: $id, kind: VET, name: "Bob", phone: "0100 000000" }) { id } }`,
      { id: ann.farmId },
    );
    expect(code(res)).toBe('NOT_FOUND');
  },
  updateContact: async (bob, ann) => {
    for (const id of [ann.contactId, ann.personalContactId]) {
      const res = await bob(
        `mutation ($id: ID!) { updateContact(id: $id, input: { kind: VET, name: "Bob", phone: "0100 000000" }) { id } }`,
        { id },
      );
      expect(code(res)).toBe('NOT_FOUND');
    }
  },
  deleteContact: async (bob, ann) => {
    for (const id of [ann.contactId, ann.personalContactId]) {
      const res = await bob(`mutation ($id: ID!) { deleteContact(id: $id) }`, { id });
      expect(res.data).toEqual({ deleteContact: false });
    }
  },
  taggedAnimals: async (bob, ann) => {
    const res = await bob(`query ($id: ID!) { taggedAnimals(farmId: $id) { id } }`, {
      id: ann.farmId,
    });
    expect(code(res)).toBe('NOT_FOUND');
  },
  addTaggedAnimal: async (bob, ann) => {
    const res = await bob(
      `mutation ($id: ID!) { addTaggedAnimal(input: { farmId: $id, tag: "BOB 1", species: SHEEP, sex: FEMALE }) { id } }`,
      { id: ann.farmId },
    );
    expect(code(res)).toBe('NOT_FOUND');
  },
  updateTaggedAnimal: async (bob, ann) => {
    const res = await bob(
      `mutation ($id: ID!) { updateTaggedAnimal(id: $id, input: { name: "Mine" }) { id } }`,
      { id: ann.taggedId },
    );
    expect(code(res)).toBe('NOT_FOUND');
  },
  deleteTaggedAnimal: async (bob, ann) => {
    const res = await bob(`mutation ($id: ID!) { deleteTaggedAnimal(id: $id) }`, {
      id: ann.taggedId,
    });
    expect(res.data).toEqual({ deleteTaggedAnimal: false });
  },
  documents: async (bob, ann) => {
    for (const vars of [{ farmId: ann.farmId }, { petId: ann.animalId }]) {
      const res = await bob(
        `query ($farmId: ID, $petId: ID) { documents(farmId: $farmId, petId: $petId) { id } }`,
        vars,
      );
      expect(code(res)).toBe('NOT_FOUND');
    }
  },
  documentFile: async (bob, ann) => {
    for (const id of [ann.documentId, ann.petDocumentId]) {
      const res = await bob(`query ($id: ID!) { documentFile(id: $id) { contentBase64 } }`, { id });
      expect(code(res)).toBe('NOT_FOUND');
    }
  },
  expiringDocuments: async (bob) => {
    expect((await bob(`query { expiringDocuments { id } }`)).data).toEqual({
      expiringDocuments: [],
    });
  },
  addDocument: async (bob, ann) => {
    for (const [scope, id] of [
      ['farmId', ann.farmId],
      ['petId', ann.animalId],
    ] as const) {
      const res = await bob(
        `mutation ($id: ID!) { addDocument(input: { ${scope}: $id, kind: OTHER, fileName: "a.pdf", contentBase64: "${DOC}" }) { id } }`,
        { id },
      );
      expect(code(res)).toBe('NOT_FOUND');
    }
  },
  updateDocument: async (bob, ann) => {
    for (const id of [ann.documentId, ann.petDocumentId]) {
      const res = await bob(
        `mutation ($id: ID!) { updateDocument(id: $id, input: { title: "Mine" }) { id } }`,
        { id },
      );
      expect(code(res)).toBe('NOT_FOUND');
    }
  },
  deleteDocument: async (bob, ann) => {
    for (const id of [ann.documentId, ann.petDocumentId]) {
      const res = await bob(`mutation ($id: ID!) { deleteDocument(id: $id) }`, { id });
      expect(res.data).toEqual({ deleteDocument: false });
    }
  },
  cameras: async (bob, ann) => {
    const res = await bob(`query ($id: ID!) { cameras(farmId: $id) { id } }`, { id: ann.farmId });
    expect(code(res)).toBe('NOT_FOUND');
  },
  addCamera: async (bob, ann) => {
    const res = await bob(
      `mutation ($id: ID!) { addCamera(input: { farmId: $id, name: "Bob", url: "https://x.example.com" }) { id } }`,
      { id: ann.farmId },
    );
    expect(code(res)).toBe('NOT_FOUND');
  },
  updateCamera: async (bob, ann) => {
    const res = await bob(
      `mutation ($id: ID!) { updateCamera(id: $id, input: { name: "Mine" }) { id } }`,
      { id: ann.cameraId },
    );
    expect(code(res)).toBe('NOT_FOUND');
  },
  deleteCamera: async (bob, ann) => {
    const res = await bob(`mutation ($id: ID!) { deleteCamera(id: $id) }`, { id: ann.cameraId });
    expect(res.data).toEqual({ deleteCamera: false });
  },
  // Creates Bob's own demo farm; the snapshot proves Ann's data is untouched.
  createDemoFarm: async (bob) => {
    const res = await bob(`mutation { createDemoFarm(postcode: "UB8 3PH") { id } }`);
    expect(res.errors).toBeUndefined();
  },
};

// A minimal call to each protected operation, used to check it refuses anonymous users.
const ANONYMOUS_CALLS: Record<string, string> = {
  farms: `query { farms { id } }`,
  farm: `query { farm(id: "x") { id } }`,
  holdingRegister: `query { holdingRegister(farmId: "x") { headCountAfter } }`,
  registerEvents: `query { registerEvents(farmId: "x") { id } }`,
  medicines: `query { medicines(farmId: "x") { id } }`,
  silagePlan: `query { silagePlan(farmId: "x", input: { crop: CLAMP, swath: SPREAD, startingDryMatterPct: 18, freshYieldTPerHa: 25 }) { maxWiltHours } }`,
  recordRegisterEvent: `mutation { recordRegisterEvent(input: { groupId: "x", kind: DEATH, date: "2026-06-01", count: 1 }) { id } }`,
  voidRegisterEvent: `mutation { voidRegisterEvent(id: "x", reason: "x") { id } }`,
  addMedicine: `mutation { addMedicine(farmId: "x", input: { productName: "X" }) { id } }`,
  updateMedicine: `mutation { updateMedicine(id: "x", input: { productName: "X" }) { id } }`,
  deleteMedicine: `mutation { deleteMedicine(id: "x") }`,
  createDemoFarm: `mutation { createDemoFarm(postcode: "UB8 3PH") { id } }`,
  contacts: `query { contacts { id } }`,
  emergencyContacts: `query { emergencyContacts { id } }`,
  addContact: `mutation { addContact(input: { kind: VET, name: "X", phone: "0100 000000" }) { id } }`,
  updateContact: `mutation { updateContact(id: "x", input: { kind: VET, name: "X", phone: "0100" }) { id } }`,
  deleteContact: `mutation { deleteContact(id: "x") }`,
  taggedAnimals: `query { taggedAnimals(farmId: "x") { id } }`,
  addTaggedAnimal: `mutation { addTaggedAnimal(input: { farmId: "x", tag: "X", species: SHEEP, sex: FEMALE }) { id } }`,
  updateTaggedAnimal: `mutation { updateTaggedAnimal(id: "x", input: { name: "X" }) { id } }`,
  deleteTaggedAnimal: `mutation { deleteTaggedAnimal(id: "x") }`,
  documents: `query { documents(farmId: "x") { id } }`,
  cameras: `query { cameras(farmId: "x") { id } }`,
  addCamera: `mutation { addCamera(input: { farmId: "x", name: "X", url: "https://x.example.com" }) { id } }`,
  updateCamera: `mutation { updateCamera(id: "x", input: { name: "X" }) { id } }`,
  deleteCamera: `mutation { deleteCamera(id: "x") }`,
  documentFile: `query { documentFile(id: "x") { contentBase64 } }`,
  expiringDocuments: `query { expiringDocuments { id } }`,
  addDocument: `mutation { addDocument(input: { farmId: "x", kind: OTHER, fileName: "a.pdf", contentBase64: "${DOC}" }) { id } }`,
  updateDocument: `mutation { updateDocument(id: "x", input: { title: "X" }) { id } }`,
  deleteDocument: `mutation { deleteDocument(id: "x") }`,
  animals: `query { animals { id } }`,
  animal: `query { animal(id: "x") { id } }`,
  createAnimal: `mutation { createAnimal(name: "Rex", species: "dog", category: PET) { id } }`,
  createFarm: `mutation { createFarm(input: { name: "X", postcode: "UB8 3PH" }) { id } }`,
  addLogEntry: `mutation { addLogEntry(animalId: "x", date: "2026-06-01", type: "Check") { id } }`,
  deleteLogEntry: `mutation { deleteLogEntry(id: "x") }`,
  inviteMember: `mutation { inviteMember(farmId: "x", email: "a@b.co", role: VIEWER) { id } }`,
  cancelInvite: `mutation { cancelInvite(id: "x") }`,
  setMemberRole: `mutation { setMemberRole(farmId: "x", userId: "y", role: VIEWER) }`,
  removeMember: `mutation { removeMember(farmId: "x", userId: "y") }`,
  updateFarm: `mutation { updateFarm(id: "x", input: { name: "X" }) { id } }`,
  deleteFarm: `mutation { deleteFarm(id: "x", confirmName: "X") }`,
  updateField: `mutation { updateField(id: "x", input: { name: "X" }) { id } }`,
  setFieldArchived: `mutation { setFieldArchived(id: "x", archived: true) { id } }`,
  archiveLivestockGroup: `mutation { archiveLivestockGroup(id: "x", input: { archivedOn: "2026-06-01", reason: "x" }) { id } }`,
  restoreLivestockGroup: `mutation { restoreLivestockGroup(id: "x") { id } }`,
  updateTask: `mutation { updateTask(id: "x", input: { title: "X" }) { id } }`,
  deleteTask: `mutation { deleteTask(id: "x") }`,
  correctTreatment: `mutation { correctTreatment(id: "x", input: {}, reason: "x") { id } }`,
  voidTreatment: `mutation { voidTreatment(id: "x", reason: "x") { id } }`,
  correctObservation: `mutation { correctObservation(id: "x", input: {}, reason: "x") { id } }`,
  voidObservation: `mutation { voidObservation(id: "x", reason: "x") { id } }`,
  updateLogEntry: `mutation { updateLogEntry(id: "x", input: { type: "X" }) { id } }`,
  updateAnimal: `mutation { updateAnimal(id: "x", input: { name: "X" }) { id } }`,
  deleteAnimal: `mutation { deleteAnimal(id: "x") }`,
  createField: `mutation { createField(input: { farmId: "x", name: "X" }) { id } }`,
  createLivestockGroup: `mutation { createLivestockGroup(input: {
    farmId: "x", name: "X", species: SHEEP, livestockClass: EWES, headCount: 1 }) { id } }`,
  updateLivestockGroup: `mutation { updateLivestockGroup(id: "x", input: { headCount: 1 }) { id } }`,
  livestockGroup: `query { livestockGroup(id: "x") { id } }`,
  treatments: `query { treatments(farmId: "x", from: "2026-01-01", to: "2026-12-31") { id } }`,
  recordTreatment: `mutation { recordTreatment(input: {
    groupId: "x", date: "2026-06-01", productName: "X", animalsTreated: 1,
    administeredBy: "X", meatWithdrawalDays: 0 }) { id } }`,
  recordObservation: `mutation { recordObservation(input: {
    groupId: "x", date: "2026-06-01", type: "Check" }) { id } }`,
  briefing: `query { briefing(farmId: "x") { date } }`,
  refreshBriefing: `mutation { refreshBriefing(farmId: "x") { date } }`,
  tasks: `query { tasks(farmId: "x") { id } }`,
  createTask: `mutation { createTask(input: { groupId: "x", title: "X", dueDate: "2026-06-01" }) { id } }`,
  setTaskDone: `mutation { setTaskDone(id: "x", done: true) { id } }`,
  briefingPreferences: `query { briefingPreferences(farmId: "x") { sendAt } }`,
  setBriefingPreferences: `mutation { setBriefingPreferences(farmId: "x", input: {
    emailEnabled: true, sendAt: "06:00", alwaysSend: false }) { sendAt } }`,
  moveLivestockGroup: `mutation { moveLivestockGroup(input: {
    groupId: "x", toFieldId: "y", movedOn: "2026-06-01" }) { id } }`,
};

const ANNS_DATA = /* GraphQL */ `
  query {
    farms {
      id
      name
      postcode
      members {
        email
        role
      }
      invites {
        email
        role
      }
      fields {
        id
        name
        archived
      }
      groups {
        id
        name
        archivedOn
        headCount
        currentField {
          id
        }
        movements {
          id
        }
        treatments {
          id
          batchNumber
          voided
        }
        observations {
          id
          note
          voided
        }
        withdrawal {
          inWithdrawal
        }
      }
    }
    animals {
      id
      name
      logs {
        id
      }
    }
  }
`;

async function setUpAnn(ann: Gql): Promise<AnnsData> {
  type Id = { id: string };
  const farm = await ann<{ createFarm: Id }>(
    `mutation { createFarm(input: { name: "Ann's farm", postcode: "UB8 3PH" }) { id } }`,
  );
  const farmId = farm.data!.createFarm.id;
  const field = (name: string) =>
    ann<{ createField: Id }>(
      `mutation ($farmId: ID!, $name: String!) { createField(input: { farmId: $farmId, name: $name }) { id } }`,
      { farmId, name },
    );
  const fieldId = (await field('Top')).data!.createField.id;
  const otherFieldId = (await field('Lower')).data!.createField.id;
  const group = await ann<{ createLivestockGroup: Id }>(
    `mutation ($farmId: ID!, $fieldId: ID!) {
      createLivestockGroup(input: {
        farmId: $farmId, name: "Ewes", species: SHEEP, livestockClass: EWES, headCount: 80,
        currentFieldId: $fieldId
      }) { id }
    }`,
    { farmId, fieldId },
  );
  const groupId = group.data!.createLivestockGroup.id;
  const treatment = await ann<{ recordTreatment: Id }>(
    `mutation ($groupId: ID!) { recordTreatment(input: { ${TREATMENT_FIELDS} }) { id } }`,
    { groupId },
  );
  const observation = await ann<{ recordObservation: Id }>(
    `mutation ($groupId: ID!) {
      recordObservation(input: { groupId: $groupId, date: "2026-06-01", type: "Check" }) { id }
    }`,
    { groupId },
  );
  const task = await ann<{ createTask: Id }>(
    `mutation ($groupId: ID!) {
      createTask(input: { groupId: $groupId, title: "Check water", dueDate: "2026-06-01" }) { id }
    }`,
    { groupId },
  );
  const invite = await ann<{ inviteMember: Id }>(
    `mutation ($farmId: ID!) { inviteMember(farmId: $farmId, email: "carl@example.com", role: WORKER) { id } }`,
    { farmId },
  );
  const me = await ann<{ me: Id }>(`query { me { id } }`);
  const registerEvent = await ann<{ recordRegisterEvent: Id }>(
    `mutation ($groupId: ID!) {
      recordRegisterEvent(input: { groupId: $groupId, kind: DEATH, date: "2026-05-30", count: 1 }) { id }
    }`,
    { groupId },
  );
  const medicine = await ann<{ addMedicine: Id }>(
    `mutation ($farmId: ID!) { addMedicine(farmId: $farmId, input: { productName: "Label product" }) { id } }`,
    { farmId },
  );
  const contact = await ann<{ addContact: Id }>(
    `mutation ($farmId: ID!) { addContact(input: { farmId: $farmId, kind: VET, name: "Dale Vets", phone: "0100 000000" }) { id } }`,
    { farmId },
  );
  const personalContact = await ann<{ addContact: Id }>(
    `mutation { addContact(input: { kind: VET, name: "Pet Vets", phone: "0100 000000" }) { id } }`,
  );
  const tagged = await ann<{ addTaggedAnimal: Id }>(
    `mutation ($farmId: ID!) { addTaggedAnimal(input: { farmId: $farmId, tag: "UK 1", species: SHEEP, sex: FEMALE }) { id } }`,
    { farmId },
  );
  const animal = await ann<{ createAnimal: Id }>(
    `mutation { createAnimal(name: "Bella", species: "dog", category: PET) { id } }`,
  );
  const animalId = animal.data!.createAnimal.id;
  const document = await ann<{ addDocument: Id }>(
    `mutation ($farmId: ID!) { addDocument(input: { farmId: $farmId, kind: OTHER, fileName: "a.pdf", contentBase64: "${DOC}", expiresOn: "2026-06-05" }) { id } }`,
    { farmId },
  );
  const petDocument = await ann<{ addDocument: Id }>(
    `mutation ($id: ID!) { addDocument(input: { petId: $id, kind: OTHER, fileName: "a.pdf", contentBase64: "${DOC}", expiresOn: "2026-06-05" }) { id } }`,
    { id: animalId },
  );
  const camera = await ann<{ addCamera: Id }>(
    `mutation ($farmId: ID!) { addCamera(input: { farmId: $farmId, name: "Shed", url: "https://cams.example.com" }) { id } }`,
    { farmId },
  );
  const log = await ann<{ addLogEntry: Id }>(
    `mutation ($id: ID!) { addLogEntry(animalId: $id, date: "2026-05-01", type: "Tick check") { id } }`,
    { id: animalId },
  );
  return {
    farmId,
    fieldId,
    otherFieldId,
    groupId,
    taskId: task.data!.createTask.id,
    animalId,
    logId: log.data!.addLogEntry.id,
    treatmentId: treatment.data!.recordTreatment.id,
    observationId: observation.data!.recordObservation.id,
    inviteId: invite.data!.inviteMember.id,
    userId: me.data!.me.id,
    registerEventId: registerEvent.data!.recordRegisterEvent.id,
    medicineId: medicine.data!.addMedicine.id,
    contactId: contact.data!.addContact.id,
    personalContactId: personalContact.data!.addContact.id,
    taggedId: tagged.data!.addTaggedAnimal.id,
    documentId: document.data!.addDocument.id,
    petDocumentId: petDocument.data!.addDocument.id,
    cameraId: camera.data!.addCamera.id,
  };
}

async function setUpBob(bob: Gql): Promise<BobsData> {
  const farm = await bob<{ createFarm: { id: string } }>(
    `mutation { createFarm(input: { name: "Bob's farm", postcode: "UB8 3PH" }) { id } }`,
  );
  const farmId = farm.data!.createFarm.id;
  const group = await bob<{ createLivestockGroup: { id: string } }>(
    `mutation ($farmId: ID!) {
      createLivestockGroup(input: {
        farmId: $farmId, name: "Bob's flock", species: SHEEP, livestockClass: EWES, headCount: 10
      }) { id }
    }`,
    { farmId },
  );
  return { farmId, groupId: group.data!.createLivestockGroup.id };
}

function operationNames(): string[] {
  const schema = buildSchema(typeDefs);
  const fields = (type: GraphQLObjectType | null | undefined) =>
    Object.keys(type?.getFields() ?? {});
  return [...fields(schema.getQueryType()), ...fields(schema.getMutationType())];
}

describe('farm and owner scoping (FR-8.4)', () => {
  let ann: Gql;
  let bob: Gql;
  let annsData: AnnsData;
  let bobsData: BobsData;

  beforeEach(async () => {
    const t = buildTestApp();
    ann = await t.signedIn('ann@example.com');
    bob = await t.signedIn('bob@example.com');
    annsData = await setUpAnn(ann);
    bobsData = await setUpBob(bob);
  });

  it('covers every query and mutation in the schema', () => {
    // A new operation must be added to CROSS_USER (or PUBLIC) before this passes.
    const covered = new Set([...PUBLIC, ...OWN_INVITES, ...Object.keys(CROSS_USER)]);
    expect(operationNames().filter((name) => !covered.has(name))).toEqual([]);
    expect(Object.keys(ANONYMOUS_CALLS).sort()).toEqual(Object.keys(CROSS_USER).sort());
  });

  /** Everything of Ann's that Bob might try to read or change. */
  const snapshot = async () => [
    await ann(ANNS_DATA),
    await ann(
      `query ($farmId: ID!) {
        tasks(farmId: $farmId) { id title done }
        holdingRegister(farmId: $farmId) { headCountAfter event { id voided } }
        medicines(farmId: $farmId) { id productName finishedOn }
        contacts(farmId: $farmId) { id name phone }
        personal: contacts { id name phone }
        taggedAnimals(farmId: $farmId) { id tag name status }
        documents(farmId: $farmId) { id title }
        cameras(farmId: $farmId) { id name url }
        expiringDocuments { id title }
        briefingPreferences(farmId: $farmId) { emailEnabled sendAt alwaysSend }
      }`,
      { farmId: annsData.farmId },
    ),
  ];

  it.each(Object.keys(CROSS_USER))('%s: Bob can’t reach Ann’s data', async (operation) => {
    const before = await snapshot();
    await CROSS_USER[operation]!(bob, annsData, bobsData);
    expect(await snapshot()).toEqual(before);
  });

  it.each(Object.entries(ANONYMOUS_CALLS))(
    '%s: refuses anonymous users',
    async (_operation, query) => {
      const { gql } = buildTestApp();
      const res = await gql(query);
      expect(code(res)).toBe('UNAUTHENTICATED');
    },
  );

  it('still lets Ann see all her own data', async () => {
    const res = await ann<{
      farms: Array<{ groups: Array<{ movements: unknown[] }> }>;
      animals: Array<{ logs: unknown[] }>;
    }>(ANNS_DATA);
    expect(res.data!.farms).toHaveLength(1);
    expect(res.data!.farms[0]!.groups[0]!.movements).toHaveLength(1);
    expect(res.data!.animals[0]!.logs).toHaveLength(1);
  });
});
