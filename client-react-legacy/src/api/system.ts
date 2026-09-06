import { defineApi } from './define-api';
import { systemContracts } from '@butler/api-contracts';

export const systemApi = {
  userList: defineApi(systemContracts.userList),
  roleOptions: defineApi(systemContracts.roleOptions),
  userCreate: defineApi(systemContracts.userCreate),
  userUpdate: defineApi(systemContracts.userUpdate),
  userResetPassword: defineApi(systemContracts.userResetPassword),
  userToggleStatus: defineApi(systemContracts.userToggleStatus),
  logList: defineApi(systemContracts.logList),
};
