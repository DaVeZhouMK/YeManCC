import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compactFanStatus } from '../src/views/fanStatusText.ts';

const cases = [
  ['metadata timeout', 'FAN_INITIALIZATION_TIMEOUT: 风扇初始化超时', '风扇初始化超时'],
  ['session ACL', 'Fan Host 设备门拒绝：InvalidOperationException: Fan Host 会话令牌 ACL 不允许私有能力使用', '风扇会话权限异常'],
  ['formal startup foreign owner', 'FAN_SESSION_ACL_FOREIGN_OWNER', '风扇会话权限异常'],
  ['formal startup foreign allow', '启动风扇失败：FAN_SESSION_ACL_FOREIGN_ALLOW', '风扇会话权限异常'],
  ['formal ACL access failure', 'FAN_SESSION_ACL_UNREADABLE', '风扇会话权限异常'],
  ['unclassified handshake rejection', 'Fan Host 设备门拒绝：握手未确认设备支持', '风扇握手未通过'],
  ['explicit model rejection', 'FAN_DEVICE_GATE_DENIED: 设备类型不在允许范围', '机型暂未适配'],
  ['missing dependency', 'Fan Host 设备门拒绝：程序集缺失', '风扇环境不可用'],
  ['unsupported fan', 'FAN_DEVICE_GATE_DENIED: FAN_UNSUPPORTED', '机型暂不支持'],
  ['authentication failure', 'Fan Host 设备门拒绝：AUTH_REJECTED', '风扇授权失败'],
  ['confirmed control', '控制已开启', '控制已开启'],
];

for (const [name, detail, expected] of cases) {
  test(name, () => assert.equal(compactFanStatus(detail), expected));
}
