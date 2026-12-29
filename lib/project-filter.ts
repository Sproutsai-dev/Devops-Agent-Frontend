"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { api } from "@/lib/core";

export type Project = { id: string; name: string };

const STORAGE_KEY = "ops-project";
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

/** Remember the project whose chats are shown. An empty id shows every project. */
export function selectProject(id: string) {
  if (id) window.localStorage.setItem(STORAGE_KEY, id);
  else window.localStorage.removeItem(STORAGE_KEY);
  listeners.forEach((listener) => listener());
}

export type ProjectFilter = { projects: Project[]; id: string; name: string };

/** The project picked in the chat list. It stays picked from page to page, until another one is picked. */
export function useProjectFilter(): ProjectFilter {
  const saved = useSyncExternalStore(subscribe, () => window.localStorage.getItem(STORAGE_KEY) || "", () => "");
  const [projects, setProjects] = useState<Project[] | null>(null);
  useEffect(() => {
    let gone = false;
    api("projects")
      .then(async (res) => {
        if (res.ok && !gone) setProjects((await res.json()).projects || []);
      })
      .catch(() => undefined);
    return () => {
      gone = true;
    };
  }, []);
  const picked = projects?.find((project) => project.id === saved);
  // A project that was deleted, or that belongs to someone else, counts as none picked.
  return { projects: projects || [], id: projects && !picked ? "" : saved, name: picked?.name || "" };
}
