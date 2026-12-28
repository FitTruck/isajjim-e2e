import { expect } from '@playwright/test';
import { Client } from '@stomp/stompjs';
import { auth } from './app';
import { BACKEND, type Session } from './stack';

export interface LiveRoom {
  ready(): Promise<void>;
  send(content: string): void;
  /** What the given user has said since this connection opened, as it was delivered. */
  heardFrom(user: Session): string[];
  close(): Promise<void>;
}

/** Opens a chat room over STOMP, as both apps do. Needs the global WebSocket of Node 22. */
export function joinRoom(session: Session, roomId: number): LiveRoom {
  const messages: Array<{ senderId: number; content: string }> = [];
  let failure = '';
  const client = new Client({
    brokerURL: `${BACKEND.replace('http', 'ws')}/ws/chat`,
    connectHeaders: auth(session),
    reconnectDelay: 0, // a dropped connection is a finding, not something to repair here
    onConnect: () => {
      client.subscribe(`/sub/chat/rooms/${roomId}`, ({ body }) => { messages.push(JSON.parse(body)); });
    },
    onStompError: ({ headers, body }) => { failure ||= `STOMP error: ${headers.message} ${body}`; },
    onWebSocketError: ({ message }) => { failure ||= `WebSocket error: ${message}`; },
    onWebSocketClose: ({ code, reason }) => { failure ||= `closed by the server: ${code} ${reason}`; },
  });
  const assertOpen = () => {
    if (failure) throw new Error(`chat room ${roomId}: ${failure}`);
  };
  const send = (content: string) => {
    assertOpen();
    client.publish({
      destination: `/pub/chat/rooms/${roomId}/messages`, body: JSON.stringify({ content, type: 'TEXT' }),
    });
  };
  const heardFrom = ({ userId }: Session) => {
    assertOpen();
    return messages.filter(({ senderId }) => senderId === userId).map(({ content }) => content);
  };

  const ready = async () => {
    client.activate();
    // The broker sends no receipt for a subscription, and a message sent too early is not delivered.
    // Hearing our own message is the only proof that the subscription is live.
    await expect.poll(() => {
      if (heardFrom(session).length > 0) return true;
      if (client.connected) send('연결 확인');
      return false;
    }, { message: `chat room ${roomId} is live`, timeout: 15_000, intervals: [100, 250, 500] }).toBe(true);
  };
  return { ready, send, heardFrom, close: () => client.deactivate() };
}
