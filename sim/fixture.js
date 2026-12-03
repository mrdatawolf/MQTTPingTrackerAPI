// Made-up identities for the dev simulator. UUIDs are fixed so labels and
// alert state stored against them survive simulator restarts. Names are for
// logs and the control endpoint only: real payloads carry UUIDs, never names
// (see MQTTPingTracker/PLAN.md).
export const fixture = {
  clientId: '95327bd1-8211-4baa-995b-60ef44f124db',
  clientName: 'Sim Client',
  locations: [
    { id: 'c9ed9362-7364-4d51-aec6-b3c6139d420e', name: 'HQ' },
    { id: 'f0dfea41-18c4-44dd-978e-2dd90340fc2c', name: 'Branch' },
  ],
  devices: [
    {
      id: 'ed2bbabf-8b96-4061-8c99-d9e5cad22a12', name: 'hq-agent-1',
      locationId: 'c9ed9362-7364-4d51-aec6-b3c6139d420e',
      targets: [
        { id: '9705590c-cee6-4ba6-9604-0c48f3b1d9f6', name: 'HQ router', baseMs: 1 },
        { id: '1253d151-e481-4ebf-bfec-f42372f9c919', name: 'ISP gateway', baseMs: 8 },
        { id: '0ee1a37d-3268-4c47-8a56-e98ee6d73916', name: 'Public DNS', baseMs: 18 },
      ],
    },
    {
      id: '716a6b33-f7e0-4415-ab13-6b8c0e3dcb82', name: 'hq-agent-2',
      locationId: 'c9ed9362-7364-4d51-aec6-b3c6139d420e',
      targets: [
        { id: '14387263-ec74-4dd1-9def-4f572d752493', name: 'File server', baseMs: 2 },
        { id: '6e455450-ca6f-4789-a08e-7323eb50d077', name: 'Printer', baseMs: 3 },
        { id: 'aaff1597-a7ea-49ae-8197-1543d4acca56', name: 'Branch VPN', baseMs: 32 },
      ],
    },
    {
      id: '23b3cc78-6818-493c-86b9-72dc1a388e4a', name: 'branch-agent-1',
      locationId: 'f0dfea41-18c4-44dd-978e-2dd90340fc2c',
      targets: [
        { id: '7a0e2472-298a-4dc4-a327-46d1a36a11b3', name: 'Branch router', baseMs: 1 },
        { id: 'd9b84f1c-6cd0-4b73-ae54-b916c6dd5624', name: 'Public DNS', baseMs: 24 },
      ],
    },
  ],
};
