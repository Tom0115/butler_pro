import { dictionariesContracts } from '@butler/api-contracts';
import { defineEndpointCaller } from './endpoint';

export const brandApi = {
  list: defineEndpointCaller(dictionariesContracts.brandList, { readOnly: true }),
};
