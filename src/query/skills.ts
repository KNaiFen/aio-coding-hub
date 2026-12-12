// Usage:
// - Query adapters for `src/services/skills.ts`, used by skills pages/views.

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  skillRepoDelete,
  skillRepoDiscoverAvailable,
  skillRepoUpsert,
  skillInstallToLocal,
  skillReposList,
  skillSetEnabled,
  skillUninstall,
  skillsDiscoverAvailable,
  skillsInstalledList,
  skillLocalDelete,
  skillsLocalList,
  skillImportLocal,
  skillReturnToLocal,
  skillCheckUpdates,
  skillUpdate,
  normalizeSkillLocalDirName,
  type AvailableSkillSummary,
  type InstalledSkillSummary,
  type LocalSkillSummary,
  type SkillRepoSummary,
  type SkillUpdateInfo,
  validateSkillsWorkspaceId,
} from "../services/workspace/skills";
import { skillsKeys } from "./keys";

function mergeDiscoveredRepoRows(
  current: AvailableSkillSummary[] | undefined,
  repo: SkillRepoSummary,
  rows: AvailableSkillSummary[]
) {
  return [
    ...(current ?? []).filter(
      (row) => row.source_git_url !== repo.git_url || row.source_branch !== repo.branch
    ),
    ...rows,
  ].sort((left, right) => left.name.localeCompare(right.name));
}

export function useSkillReposListQuery(options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: skillsKeys.reposList(),
    queryFn: () => skillReposList(),
    enabled: options?.enabled ?? true,
    placeholderData: keepPreviousData,
  });
}

export function useSkillsInstalledListQuery(
  workspaceId: number | null,
  options?: { enabled?: boolean }
) {
  const normalizedWorkspaceId = workspaceId == null ? null : validateSkillsWorkspaceId(workspaceId);

  return useQuery({
    queryKey: skillsKeys.installedList(normalizedWorkspaceId),
    queryFn: () => {
      if (normalizedWorkspaceId == null) return null;
      return skillsInstalledList(normalizedWorkspaceId);
    },
    enabled: normalizedWorkspaceId != null && (options?.enabled ?? true),
  });
}

export function useSkillsLocalListQuery(
  workspaceId: number | null,
  options?: { enabled?: boolean }
) {
  const normalizedWorkspaceId = workspaceId == null ? null : validateSkillsWorkspaceId(workspaceId);

  return useQuery({
    queryKey: skillsKeys.localList(normalizedWorkspaceId),
    queryFn: () => {
      if (normalizedWorkspaceId == null) return null;
      return skillsLocalList(normalizedWorkspaceId);
    },
    enabled: normalizedWorkspaceId != null && (options?.enabled ?? true),
  });
}

export function useSkillsDiscoverAvailableQuery(refresh: boolean, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: skillsKeys.discoverAvailable(refresh),
    queryFn: () => skillsDiscoverAvailable(refresh),
    enabled: options?.enabled ?? true,
    placeholderData: keepPreviousData,
  });
}

export function useSkillRepoDiscoverAvailableMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (input: { repo: SkillRepoSummary; refresh: boolean }) =>
      skillRepoDiscoverAvailable({ repoId: input.repo.id, refresh: input.refresh }),
    onSuccess: (rows, input) => {
      if (!rows) return;
      queryClient.setQueryData<AvailableSkillSummary[]>(
        skillsKeys.discoverAvailable(input.refresh),
        (current) => mergeDiscoveredRepoRows(current, input.repo, rows)
      );
      queryClient.setQueryData<AvailableSkillSummary[]>(
        skillsKeys.discoverAvailable(false),
        (current) => mergeDiscoveredRepoRows(current, input.repo, rows)
      );
    },
  });
}

export function useSkillRepoUpsertMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (input: {
      repoId: number | null;
      gitUrl: string;
      branch: string;
      enabled: boolean;
    }) =>
      skillRepoUpsert({
        repoId: input.repoId,
        gitUrl: input.gitUrl,
        branch: input.branch,
        enabled: input.enabled,
      }),
    onSuccess: (next) => {
      if (!next) return;
      queryClient.setQueryData<SkillRepoSummary[]>(skillsKeys.reposList(), (cur) => {
        const prev = cur ?? [];
        const exists = prev.some((r) => r.id === next.id);
        if (exists) return prev.map((r) => (r.id === next.id ? next : r));
        return [next, ...prev];
      });
      queryClient.invalidateQueries({ queryKey: skillsKeys.discoverAvailable(false) });
    },
  });
}

export function useSkillRepoDeleteMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (repoId: number) => skillRepoDelete(repoId),
    onSuccess: (ok, repoId) => {
      if (!ok) return;
      queryClient.setQueryData<SkillRepoSummary[]>(skillsKeys.reposList(), (cur) =>
        (cur ?? []).filter((r) => r.id !== repoId)
      );
      queryClient.invalidateQueries({ queryKey: skillsKeys.discoverAvailable(false) });
    },
  });
}

export function useSkillInstallToLocalMutation(workspaceId: number | null) {
  const normalizedWorkspaceId = workspaceId == null ? null : validateSkillsWorkspaceId(workspaceId);
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (input: { gitUrl: string; branch: string; sourceSubdir: string }) => {
      if (normalizedWorkspaceId == null) {
        throw new Error("SEC_INVALID_INPUT: workspaceId is required");
      }
      return skillInstallToLocal({
        workspaceId: normalizedWorkspaceId,
        gitUrl: input.gitUrl,
        branch: input.branch,
        sourceSubdir: input.sourceSubdir,
      });
    },
    onSuccess: (next) => {
      if (normalizedWorkspaceId == null) return;
      if (!next) return;
      queryClient.setQueryData<LocalSkillSummary[]>(
        skillsKeys.localList(normalizedWorkspaceId),
        (cur) => {
          const prev = cur ?? [];
          const exists = prev.some((skill) => skill.dir_name === next.dir_name);
          if (exists) {
            return prev.map((skill) => (skill.dir_name === next.dir_name ? next : skill));
          }
          return [next, ...prev];
        }
      );
    },
  });
}

export function useSkillSetEnabledMutation(workspaceId: number) {
  const normalizedWorkspaceId = validateSkillsWorkspaceId(workspaceId);
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (input: { skillId: number; enabled: boolean }) =>
      skillSetEnabled({
        workspaceId: normalizedWorkspaceId,
        skillId: input.skillId,
        enabled: input.enabled,
      }),
    onSuccess: (next) => {
      if (!next) return;
      queryClient.setQueryData<InstalledSkillSummary[]>(
        skillsKeys.installedList(normalizedWorkspaceId),
        (cur) => (cur ?? []).map((s) => (s.id === next.id ? next : s))
      );
    },
  });
}

export function useSkillUninstallMutation(workspaceId: number) {
  const normalizedWorkspaceId = validateSkillsWorkspaceId(workspaceId);
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (skillId: number) => skillUninstall(skillId),
    onSuccess: (ok, skillId) => {
      if (!ok) return;
      queryClient.setQueryData<InstalledSkillSummary[]>(
        skillsKeys.installedList(normalizedWorkspaceId),
        (cur) => (cur ?? []).filter((s) => s.id !== skillId)
      );
      queryClient.invalidateQueries({ queryKey: skillsKeys.discoverAvailable(false) });
    },
  });
}

export function useSkillImportLocalMutation(workspaceId: number) {
  const normalizedWorkspaceId = validateSkillsWorkspaceId(workspaceId);
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (dirName: string) =>
      skillImportLocal({
        workspaceId: normalizedWorkspaceId,
        dirName: normalizeSkillLocalDirName(dirName),
      }),
    onSuccess: (next) => {
      if (!next) return;
      queryClient.setQueryData<InstalledSkillSummary[]>(
        skillsKeys.installedList(normalizedWorkspaceId),
        (cur) => {
          const prev = cur ?? [];
          const exists = prev.some((s) => s.id === next.id);
          if (exists) return prev.map((s) => (s.id === next.id ? next : s));
          return [next, ...prev];
        }
      );
      queryClient.invalidateQueries({ queryKey: skillsKeys.localList(normalizedWorkspaceId) });
    },
  });
}

export function useSkillReturnToLocalMutation(workspaceId: number) {
  const normalizedWorkspaceId = validateSkillsWorkspaceId(workspaceId);
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (skillId: number) =>
      skillReturnToLocal({ workspaceId: normalizedWorkspaceId, skillId }),
    onSuccess: (ok, skillId) => {
      if (!ok) return;
      queryClient.setQueryData<InstalledSkillSummary[]>(
        skillsKeys.installedList(normalizedWorkspaceId),
        (cur) => (cur ?? []).filter((s) => s.id !== skillId)
      );
      queryClient.invalidateQueries({ queryKey: skillsKeys.localList(normalizedWorkspaceId) });
      queryClient.invalidateQueries({ queryKey: skillsKeys.discoverAvailable(false) });
    },
  });
}

export function useSkillLocalDeleteMutation(workspaceId: number) {
  const normalizedWorkspaceId = validateSkillsWorkspaceId(workspaceId);
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (dirName: string) =>
      skillLocalDelete({
        workspaceId: normalizedWorkspaceId,
        dirName: normalizeSkillLocalDirName(dirName),
      }),
    onSuccess: (ok, dirName) => {
      if (!ok) return;
      const normalizedDirName = normalizeSkillLocalDirName(dirName);
      queryClient.setQueryData<LocalSkillSummary[]>(
        skillsKeys.localList(normalizedWorkspaceId),
        (cur) => (cur ?? []).filter((skill) => skill.dir_name !== normalizedDirName)
      );
    },
  });
}

export function useSkillCheckUpdatesMutation(workspaceId: number) {
  const normalizedWorkspaceId = validateSkillsWorkspaceId(workspaceId);
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async () => skillCheckUpdates(normalizedWorkspaceId),
    onSuccess: () => {
      // Invalidate installed list to refresh any stale data
      queryClient.invalidateQueries({ queryKey: skillsKeys.installedList(normalizedWorkspaceId) });
    },
  });
}

export function useSkillUpdateMutation(workspaceId: number) {
  const normalizedWorkspaceId = validateSkillsWorkspaceId(workspaceId);
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (skillId: number) =>
      skillUpdate({ workspaceId: normalizedWorkspaceId, skillId }),
    onSuccess: (next) => {
      if (!next) return;
      queryClient.setQueryData<InstalledSkillSummary[]>(
        skillsKeys.installedList(normalizedWorkspaceId),
        (cur) => {
          const prev = cur ?? [];
          const found = prev.some((s) => s.id === next.id);
          if (!found) return [next, ...prev];
          return prev.map((s) => (s.id === next.id ? next : s));
        }
      );
      queryClient.invalidateQueries({ queryKey: skillsKeys.discoverAvailable(false) });
    },
  });
}

export type {
  AvailableSkillSummary,
  InstalledSkillSummary,
  LocalSkillSummary,
  SkillRepoSummary,
  SkillUpdateInfo,
};
