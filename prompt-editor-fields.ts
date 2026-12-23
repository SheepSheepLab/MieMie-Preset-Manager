// Copyright (C) 2026 SheepSheepLab
// SPDX-License-Identifier: GPL-3.0-or-later
import { validInjectionNumber } from './model';

/** Validate only edits. An existing native value never invalidates another field. */
export function readInjectionNumber(input: HTMLInputElement, key: 'injection_depth' | 'injection_order'): number {
  const value = input.valueAsNumber;
  const valid = validInjectionNumber(key, value);
  input.setCustomValidity(valid ? '' : key === 'injection_depth'
    ? '深度请填 0 或正整数，数字过大会丢失精度。' : '请填写有效的顺序，数字过大会丢失精度。');
  return valid ? value : NaN;
}

/** Shared labels/options from the official Prompt editor; no native fields are inferred. */
export const EDITOR_KEYS = ['name','role','content','injection_position','injection_depth','injection_order','injection_trigger','forbid_overrides'] as const;
export const EDITOR_ROLES = [['system','系统'],['user','用户'],['assistant','AI 助手']] as const;
export const EDITOR_TRIGGERS = [['normal','普通生成'],['continue','继续'],['impersonate','代写用户'],['swipe','滑动重试'],['regenerate','重新生成'],['quiet','静默生成']] as const;
