// test/tintin-tts-transient.test.ts — TTS 请求瞬态错误判定回归
// （2026-11-29 用户报障「服务端显示克隆全部完成，客户端仍报批量克隆失败」：宿主日志 21:02:09
//  POST /indextts/tts ECONNRESET、21:10:16 同端点 Request timeout，而服务端任务 completed。
//  根因=公网慢线（实测 599KB 响应 105s，≈5.7KB/s；慢时 392B/s）+ 旧判定把不带 errno 的
//  'Request timeout'（响应体未收全）当确定性错误直接失败、不重试。）
import { describe, expect, it } from 'vitest'
import { isTransientTtsError } from '../lib/montage/voice-ipc.js'

const errWith = (message: string, code?: string) => Object.assign(new Error(message), code ? { code } : {})

describe('isTransientTtsError（连接类错误一律按瞬态重试）', () => {
  it('响应体未收全的 Request timeout 属瞬态（1129 实况：服务端已完成、客户端超时）', () => {
    expect(isTransientTtsError(errWith('Request timeout'))).toBe(true)
  })

  it('连接重置/中断/挂断/网络不可达均属瞬态（含 errno 与纯消息两种形态）', () => {
    for (const msg of ['read ECONNRESET', 'connect ETIMEDOUT 192.168.111.31:8000', 'socket hang up', 'connect EPIPE', 'connect ENETUNREACH', 'connect ECONNREFUSED']) {
      expect(isTransientTtsError(errWith(msg))).toBe(true)
    }
    expect(isTransientTtsError(errWith('boom', 'ECONNRESET'))).toBe(true)
  })

  it('确定性问题不属瞬态（服务端明确 4xx/业务错误不重试）；空值安全', () => {
    expect(isTransientTtsError(errWith('不可用'))).toBe(false)
    expect(isTransientTtsError(errWith('音频格式不支持'))).toBe(false)
    expect(isTransientTtsError(null)).toBe(false)
    expect(isTransientTtsError(undefined)).toBe(false)
  })
})
