import assert from 'node:assert/strict';
import { test } from 'node:test';
import { themeConfig } from './index.ts';
import { radius, seed, palette, semantic } from '../tokens/index.ts';

test('主题槽位映射到自有语义色', () => {
  const token = themeConfig.token as NonNullable<typeof themeConfig.token>;
  assert.equal(token.colorPrimary, semantic.primary);
  assert.equal(token.colorSuccess, semantic.success);
  assert.equal(token.colorWarning, semantic.warning);
  assert.equal(token.colorError, semantic.error);
  assert.equal(token.colorInfo, semantic.info);
  assert.equal(token.colorSuccessText, semantic.successText);
  assert.equal(token.colorWarningText, semantic.warningText);
  assert.equal(token.colorErrorText, semantic.errorText);
  assert.equal(token.colorInfoText, semantic.infoText);
  assert.equal(token.colorSuccessHover, semantic.successHover);
  assert.equal(token.colorSuccessActive, semantic.successPressed);
  assert.equal(token.colorWarningHover, semantic.warningHover);
  assert.equal(token.colorWarningActive, semantic.warningPressed);
  assert.equal(token.colorInfoHover, semantic.infoHover);
  assert.equal(token.colorInfoActive, semantic.infoPressed);
  assert.equal(token.colorWarningOutline, semantic.warningBg);
  assert.equal(token.colorErrorOutline, semantic.errorBg);
  assert.equal(token.colorText, semantic.textBody);
  assert.equal(token.colorTextSecondary, semantic.textSub);
  assert.equal(token.colorTextPlaceholder, semantic.textWeak);
  assert.equal(token.colorTextDisabled, semantic.textFaint);
  assert.equal(token.colorBgMask, semantic.mask);
  assert.equal(token.colorBgSolid, palette.zinc[800]);
  assert.equal(token.colorBgSolidHover, palette.zinc[900]);
  assert.equal(token.colorBgSolidActive, palette.zinc[950]);
  assert.equal(token.colorBgTextHover, semantic.controlHoverBg);
  assert.equal(token.colorBgTextActive, semantic.surfaceShade);
  assert.equal(token.controlItemBgActive, semantic.primaryBg);
  assert.equal(token.controlItemBgActiveDisabled, semantic.surfaceMuted);
  assert.equal(token.colorBorder, semantic.controlBorder);
  assert.equal(token.colorBorderSecondary, semantic.line);
  assert.equal(token.controlItemBgHover, semantic.controlHoverBg);
  assert.equal(token.colorBgContainerDisabled, semantic.surfaceShade);
  assert.equal(token.colorBgLayout, semantic.bgCanvas);
  assert.equal(token.colorBgContainer, semantic.surface);
  assert.equal(token.controlHeight, Number.parseFloat(seed.controlHeightMedium));
  assert.equal(token.borderRadius, Number.parseFloat(radius.md));
});

test('DatePicker 组件 token 映射到语义色', () => {
  const components = themeConfig.components as NonNullable<typeof themeConfig.components>;
  assert.equal(components.DatePicker?.cellHoverBg, semantic.controlHoverBg);
  assert.equal(components.DatePicker?.cellActiveWithRangeBg, semantic.primaryBg);
  assert.equal(components.DatePicker?.cellHoverWithRangeBg, semantic.primaryBg);
  assert.equal(components.DatePicker?.cellRangeBorderColor, palette.blue[300]);
  assert.equal(components.DatePicker?.cellBgDisabled, semantic.surfaceShade);
});

test('主题配置不包含 AntD 默认色板值', () => {
  const serialized = JSON.stringify(themeConfig);
  for (const value of ['#1677ff', '#52c41a', '#faad14', '#ff4d4f']) {
    assert.ok(!serialized.includes(value), `${value} 不应进入主题配置`);
  }
});
