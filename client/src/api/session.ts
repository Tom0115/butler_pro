export interface SessionPort {
  getToken(): string | null;
  onUnauthorized(): void;
}

const anonymousPort: SessionPort = {
  getToken: () => null,
  onUnauthorized: () => {},
};

let activePort: SessionPort = anonymousPort;

export function registerSessionPort(port: SessionPort): void {
  activePort = port;
}

export function getSessionToken(): string | null {
  return activePort.getToken();
}

export function notifyUnauthorized(): void {
  activePort.onUnauthorized();
}
