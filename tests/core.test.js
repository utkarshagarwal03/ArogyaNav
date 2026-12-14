import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

const storage = new Map();
globalThis.localStorage = {
  getItem: key => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: key => storage.delete(key),
  clear: () => storage.clear(),
};

const mapGraphStore = await import('../src/data/mapGraphStore.js');
const {
  DEPARTMENTS,
  HOSPITAL_LOCATIONS,
  H2_INITIAL_DOCTORS,
  H2_DEPARTMENTS,
  H2_LOCATIONS,
  generateHospitalId,
  generateRoute,
  injectGraphStore,
} = await import('../src/data/hospitalData.js');
const { processAiQuery } = await import('../src/data/aiKnowledgeBase.js');
const {
  pullDoctorStatusFromCloud,
  pushDoctorStatusToCloud,
} = await import('../src/data/firebaseSync.js');

injectGraphStore(mapGraphStore);

beforeEach(() => {
  storage.clear();
});

test('Apollo map routes from its entrance to its basement blood bank', () => {
  const department = H2_DEPARTMENTS.find(dept => dept.id === 'H2-DEPT-015');
  const route = generateRoute('H2', H2_LOCATIONS['H2-LOC-A1'], department);

  assert.ok(route);
  assert.ok(route.path.includes('B1::H2-LOC-F1'));
  assert.equal(route.path.at(-1), 'B1::H2-LOC-F1');
});

test('stored Apollo maps move basement QR locations to their declared floor', () => {
  const legacyGraph = mapGraphStore.loadGraph('H2');
  const f1Node = legacyGraph.floors.B1.nodes['H2-LOC-F1'];
  delete legacyGraph.floors.B1.nodes['H2-LOC-F1'];
  legacyGraph.floors['4F'].nodes['H2-LOC-F1'] = f1Node;
  legacyGraph.floors.B1.edges = legacyGraph.floors.B1.edges.filter(
    edge => edge.from !== 'H2-LOC-F1' && edge.to !== 'H2-LOC-F1'
  );
  legacyGraph.floors['4F'].edges.push({
    id: 'legacy-f1-link',
    from: 'H2-ELEV-4F',
    to: 'H2-LOC-F1',
    distance: 25,
    accessible: true,
  });
  mapGraphStore.saveGraph('H2', legacyGraph);

  const normalized = mapGraphStore.loadGraph('H2');
  assert.ok(normalized.floors.B1.nodes['H2-LOC-F1']);
  assert.equal(normalized.floors['4F'].nodes['H2-LOC-F1'], undefined);
});

test('resetting Apollo preserves the Manipal graph and resets only Apollo', () => {
  const sentinel = { version: 2, floors: { test: { nodes: {}, edges: [] } } };
  mapGraphStore.saveGraph('H1', sentinel);

  mapGraphStore.resetGraph('H2');

  assert.deepEqual(mapGraphStore.loadGraph('H1'), sentinel);
  assert.ok(mapGraphStore.loadGraph('H2').floors.B1.nodes['H2-LOC-F1']);
});

test('route generation returns no route instead of fabricated directions', () => {
  const route = generateRoute('H1', {
    id: 'UNKNOWN-QR',
    floor: 'Ground Floor',
  }, DEPARTMENTS[0]);

  assert.equal(route, null);
});

test('all built-in departments are reachable from their hospital entrance', () => {
  const hospitals = [
    { id: 'H1', location: HOSPITAL_LOCATIONS['LOC-A1'], departments: DEPARTMENTS },
    { id: 'H2', location: H2_LOCATIONS['H2-LOC-A1'], departments: H2_DEPARTMENTS },
  ];

  hospitals.forEach(({ id, location, departments }) => {
    departments.forEach(department => {
      assert.ok(generateRoute(id, location, department), `${id} route to ${department.name}`);
    });
  });
});

test('linked map departments follow their graph node and turns follow canvas geometry', () => {
  const graph = {
    version: 2,
    floors: {
      GF: {
        label: 'Ground Floor',
        nodes: {
          start: { id: 'start', name: 'Entrance', type: 'checkpoint', x: 0, y: 0 },
          junction1: { id: 'junction1', name: 'Junction 1', type: 'junction', x: 10, y: 0 },
          junction2: { id: 'junction2', name: 'Junction 2', type: 'junction', x: 10, y: 10 },
          destination: {
            id: 'destination',
            name: 'Target Department',
            type: 'department',
            departmentId: 'NEW-DEPT',
            x: 20,
            y: 10,
          },
        },
        edges: [
          { id: 'e1', from: 'start', to: 'junction1', distance: 10 },
          { id: 'e2', from: 'junction1', to: 'junction2', distance: 10 },
          { id: 'e3', from: 'junction2', to: 'destination', distance: 10 },
        ],
      },
    },
    crossFloorEdges: [],
  };
  mapGraphStore.saveGraph('H1', graph);

  const route = generateRoute('H1', { id: 'start', floor: 'Ground Floor' }, {
    id: 'NEW-DEPT',
    name: 'New Department',
    shortName: 'New Department',
    floor: 'Ground Floor',
  });

  assert.ok(route);
  assert.deepEqual(
    route.steps.map(step => step.direction),
    ['straight', 'straight', 'right', 'left', 'arrived']
  );
});

test('urgent symptom matches take priority over non-emergency departments', () => {
  const heartAttack = processAiQuery('I think I am having a heart attack');
  const choking = processAiQuery('I have a fever and choking');

  assert.equal(heartAttack.targetDepartment?.shortName, 'Emergency');
  assert.equal(choking.targetDepartment?.shortName, 'Emergency');
});

test('unrecognized chatbot questions do not send users to OPD by default', () => {
  const response = processAiQuery('Can you explain this app?');

  assert.equal(response.targetDepartment, undefined);
});

test('Navi AI answers for the scanned hospital and checks its doctors only', () => {
  const response = processAiQuery(
    'Is Dr. Arjun Nair available?',
    [...H2_INITIAL_DOCTORS, { ...H2_INITIAL_DOCTORS[0], id: 'DOC-OTHER', name: 'Dr. Other Doctor' }],
    H2_LOCATIONS['H2-LOC-A1']
  );
  const pharmacy = processAiQuery('Where is Pharmacy?', [], H2_LOCATIONS['H2-LOC-A1']);

  assert.match(response.text, /Dr\. Arjun Nair/);
  assert.doesNotMatch(response.text, /Dr\. Other Doctor/);
  assert.equal(response.targetDepartment?.id, 'H2-DEPT-005');
  assert.match(pharmacy.text, /Apollo Hospitals/);
});

test('doctor attendance remains available after reload when cloud sync is disabled', async () => {
  const updatedDoctors = [{ id: 'DOC-1', name: 'Dr. Example', deptId: 'DEPT-001', status: 'on_leave' }];

  await pushDoctorStatusToCloud('H1', updatedDoctors);

  assert.deepEqual(await pullDoctorStatusFromCloud('H1'), updatedDoctors);
});

test('new hospital IDs do not reuse existing IDs', () => {
  const id = generateHospitalId(['H1', 'H2', 'H-previous']);
  assert.match(id, /^H-/);
  assert.notEqual(id, 'H-previous');
});
