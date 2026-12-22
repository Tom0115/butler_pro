import { authContracts } from '@butler/api-contracts';
import { defineEndpointCaller } from './endpoint';

export const authApi = {
  login: defineEndpointCaller(authContracts.login),
  me: defineEndpointCaller(authContracts.me, { readOnly: true }),
  changePassword: defineEndpointCaller(authContracts.changePassword),
};
