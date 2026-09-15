import { ModuleRegistry } from 'ag-grid-community';
import { AllEnterpriseModule, LicenseManager } from 'ag-grid-enterprise';

/**
 * AG Grid Enterprise 企业码。AG Grid 许可证为客户端校验（官方设计），
 * key 随前端构建进入浏览器属预期行为；如需轮换只改这一处。
 */
const AG_GRID_LICENSE_KEY =
  '[v3][RELEASE][0102]_NDkwMTU2NzkyMDk2OA==6cf3e2df791fa450b4adab45098c3966';

let ready = false;

/** Enterprise 模块注册 + 企业码注入，幂等；在首个 DataTable 渲染前执行。 */
export function ensureAgGridSetup(): void {
  if (ready) return;
  ModuleRegistry.registerModules([AllEnterpriseModule]);
  LicenseManager.setLicenseKey(AG_GRID_LICENSE_KEY);
  ready = true;
}
