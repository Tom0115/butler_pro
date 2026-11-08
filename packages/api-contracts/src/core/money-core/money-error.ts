// ---------------------------------------------------------------------------
// 金额计算内核的 fail-fast 错误类型。
// server 侧由全局异常过滤器（http-exception.filter）instanceof 捕获并协议化为
// ERR.MONEY 叶子值——内核包在全系统只有一个实例，类身份跨端一致。
// ---------------------------------------------------------------------------

export class MoneyError extends Error {
  constructor(
    message: string,
    // 建议映射的业务错误码（ERR.MONEY.*），server 全局异常过滤器直接作为响应 code
    public readonly code: 'MONEY_INVALID' | 'MONEY_OUT_OF_RANGE' = 'MONEY_INVALID',
  ) {
    super(message);
    this.name = 'MoneyError';
  }
}
