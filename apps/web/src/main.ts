import './style.css';

const get = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const url = get<HTMLInputElement>('url');
const machine = get<HTMLInputElement>('machine');
const token = get<HTMLInputElement>('token');
const status = get<HTMLSpanElement>('status');
const notice = get<HTMLElement>('notice');
const messages = get<HTMLElement>('messages');
const prompt = get<HTMLTextAreaElement>('prompt');
const send = get<HTMLButtonElement>('send');
const stop = get<HTMLButtonElement>('stop');
const connection = get<HTMLDetailsElement>('connection');

let ws: WebSocket | undefined;
let tunnelReady = false;
let bridgeReady = false;
let streaming = false;
let assistant: HTMLElement | undefined;
let assistantText = '';

const setStatus = (text: string, state = '') => {
  status.textContent = text;
  status.className = `status ${state}`;
};
const setNotice = (text = '') => {
  notice.textContent = text;
  notice.hidden = !text;
};
const updateControls = () => {
  send.disabled = !bridgeReady || streaming;
  stop.disabled = !bridgeReady || !streaming;
};
const addMessage = (role: 'user' | 'assistant' | 'tool' | 'system', text = '') => {
  const element = document.createElement('article');
  element.className = `message ${role}`;
  const label = document.createElement('strong');
  label.textContent = role === 'user' ? '你' : role === 'assistant' ? 'Pi' : role === 'tool' ? 'Tool' : '系统';
  const body = document.createElement('pre');
  body.textContent = text;
  element.append(label, body);
  messages.append(element);
  element.scrollIntoView({ block: 'end' });
  return element;
};
const bodyOf = (element: HTMLElement) => element.querySelector('pre') as HTMLPreElement;
const fail = (text: string) => { setNotice(text); setStatus('错误', 'error'); };

function handleMessage(event: MessageEvent) {
  if (typeof event.data !== 'string') { fail('收到不支持的二进制消息'); return; }
  let message: Record<string, unknown>;
  try { message = JSON.parse(event.data) as Record<string, unknown>; }
  catch { fail('收到无效 JSON'); return; }

  if (!tunnelReady) {
    if (message.type === 'tunnel.ready') { tunnelReady = true; setStatus('正在启动 Pi', 'connecting'); return; }
    if (message.type === 'error') { fail(`连接失败：${String(message.code ?? 'UNKNOWN')} ${String(message.message ?? '')}`); return; }
  }
  if (message.type === 'bridge.ready') {
    bridgeReady = message.adapter === 'pi';
    if (!bridgeReady) { fail('Mac Connector 未启用 Pi adapter'); return; }
    setStatus('已连接', 'connected');
    setNotice();
    connection.open = false;
    updateControls();
    ws?.send(JSON.stringify({ id: 'initial-state', type: 'get_state' }));
    return;
  }
  if (message.type === 'bridge.error') { fail(`Pi Bridge：${String(message.message ?? message.code ?? '错误')}`); return; }
  if (message.type === 'bridge.process_exit') { bridgeReady = false; streaming = false; updateControls(); fail(`Pi 已退出（code ${String(message.exitCode)}），请重新连接`); return; }
  if (message.type === 'response' && message.success === false) { fail(`Pi：${String(message.error ?? '命令失败')}`); return; }
  if (message.type === 'agent_start') { streaming = true; assistant = addMessage('assistant'); assistantText = ''; setStatus('Pi 正在回复', 'working'); updateControls(); return; }
  if (message.type === 'message_update') {
    const delta = message.assistantMessageEvent as Record<string, unknown> | undefined;
    if (delta?.type === 'text_delta') {
      if (!assistant) assistant = addMessage('assistant');
      assistantText += String(delta.delta ?? '');
      bodyOf(assistant).textContent = assistantText;
      assistant.scrollIntoView({ block: 'end' });
    }
    return;
  }
  if (message.type === 'tool_execution_start') { addMessage('tool', `开始 ${String(message.toolName ?? 'tool')}`); return; }
  if (message.type === 'tool_execution_update') {
    const partial = message.partialResult as { content?: Array<{ text?: string }> } | undefined;
    addMessage('tool', `${String(message.toolName ?? 'tool')}\n${partial?.content?.map((item) => item.text ?? '').join('') ?? ''}`);
    return;
  }
  if (message.type === 'tool_execution_end') { addMessage('tool', `${String(message.toolName ?? 'tool')} ${message.isError ? '失败' : '完成'}`); return; }
  if (message.type === 'message_end') { assistant = undefined; return; }
  if (message.type === 'agent_settled') { streaming = false; assistant = undefined; setStatus('已连接', 'connected'); updateControls(); }
}

get<HTMLButtonElement>('connect').onclick = () => {
  if (!url.value.trim() || !machine.value.trim() || !token.value.trim()) { setNotice('请填写 Relay URL、Machine ID 和 Web token'); return; }
  ws?.close();
  messages.replaceChildren();
  setNotice();
  tunnelReady = false; bridgeReady = false; streaming = false; assistant = undefined; assistantText = '';
  updateControls(); setStatus('连接中', 'connecting');
  const socket = new WebSocket(`${url.value.trim().replace(/\/$/, '')}/v1/tunnels`);
  ws = socket;
  socket.onopen = () => socket.send(JSON.stringify({ type: 'tunnel.open', version: 1, machineId: machine.value.trim(), token: token.value.trim() }));
  socket.onmessage = handleMessage;
  socket.onerror = () => fail('WebSocket 连接错误');
  socket.onclose = () => {
    if (ws !== socket) return;
    tunnelReady = false; bridgeReady = false; streaming = false; updateControls(); setStatus('已断开');
  };
};
get<HTMLButtonElement>('disconnect').onclick = () => ws?.close();
const requestId = () => globalThis.crypto?.randomUUID?.() ?? `req-${Date.now()}-${Math.random().toString(36).slice(2)}`;
get<HTMLFormElement>('composer').onsubmit = (event) => {
  event.preventDefault();
  const text = prompt.value.trim();
  if (!bridgeReady || !text) return;
  addMessage('user', text);
  ws?.send(JSON.stringify({ id: requestId(), type: 'prompt', message: text }));
  prompt.value = '';
};
stop.onclick = () => { if (bridgeReady) ws?.send(JSON.stringify({ id: requestId(), type: 'abort' })); };
prompt.onkeydown = (event) => {
  if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); get<HTMLFormElement>('composer').requestSubmit(); }
};
updateControls();
