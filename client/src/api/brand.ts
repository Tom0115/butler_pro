import { dictionariesContracts } from '@butler/api-contracts';
import { defineEndpointCaller } from './endpoint';

export const brandApi = {
  list: defineEndpointCaller(dictionariesContracts.brandList, { readOnly: true }),
  detail: defineEndpointCaller(dictionariesContracts.brandDetail, { readOnly: true }),
  create: defineEndpointCaller(dictionariesContracts.brandCreate),
  update: defineEndpointCaller(dictionariesContracts.brandUpdate),
  remove: defineEndpointCaller(dictionariesContracts.brandDelete),
};
