import type { RoleId } from "./roles";

export type ApiPeer = {
  userId: string;
  name: string;
  roleLabel: string;
  role: RoleId;
  avatar?: string | null;
  initials?: string | null;
  bg?: string | null;
  profileHref?: string | null;
};

export type ApiMessage = {
  id: string;
  senderId: string;
  text: string;
  createdAt: number;
  time: string;
  mine: boolean;
  file?: {
    id: string;
    url: string;
    filename: string;
    mime: string;
    bytes: number;
    kind: string;
  } | null;
};

export type ApiThread = {
  id: string;
  peer: ApiPeer;
  unread: boolean;
  messages: ApiMessage[];
  updatedAt: number;
  /** До какого момента собеседник прочитал диалог (мс) — для отметки «прочитано». */
  peerReadAt: number | null;
};
