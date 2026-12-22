import { DEFAULT_UI_SETTINGS, persistUiSettings } from "./helpers";
import { AI_CONTEXT_SIZES, type AiSlice, type AppSlice } from "./types";

export const createAiSlice: AppSlice<AiSlice> = (set) => ({
  aiEnabled: DEFAULT_UI_SETTINGS.aiEnabled,
  aiV3ChatModelId: DEFAULT_UI_SETTINGS.aiV3ChatModelId,
  aiV3RewriteModelId: DEFAULT_UI_SETTINGS.aiV3RewriteModelId,
  aiV3ContextSize: DEFAULT_UI_SETTINGS.aiV3ContextSize,
  aiPersistChats: DEFAULT_UI_SETTINGS.aiPersistChats,
  aiChatHistoryLimit: DEFAULT_UI_SETTINGS.aiChatHistoryLimit,
  aiTemperature: DEFAULT_UI_SETTINGS.aiTemperature,
  aiSystemPrompt: DEFAULT_UI_SETTINGS.aiSystemPrompt,
  aiThinkingEnabled: DEFAULT_UI_SETTINGS.aiThinkingEnabled,
  aiTranslateTargetLanguage: DEFAULT_UI_SETTINGS.aiTranslateTargetLanguage,
  aiRagRerankEnabled: DEFAULT_UI_SETTINGS.aiRagRerankEnabled,
  aiRagEmbedderId: DEFAULT_UI_SETTINGS.aiRagEmbedderId,
  subjectDatabases: [],
  aiStatusMessage: null,
  activeChatDb: null,
  activeChatGrade: null,
  activeChatTopic: null,
  activeChatFile: null,
  chatContextBudget: null,

  setAiEnabled: (enabled) => {
    set({ aiEnabled: enabled });
    void persistUiSettings({ aiEnabled: enabled });
  },
  setAiV3ChatModelId: (modelId) => {
    set({ aiV3ChatModelId: modelId });
    void persistUiSettings({ aiV3ChatModelId: modelId });
  },
  setAiV3RewriteModelId: (modelId) => {
    set({ aiV3RewriteModelId: modelId });
    void persistUiSettings({ aiV3RewriteModelId: modelId });
  },
  setAiV3ContextSize: (size) => {
    const normalized = size !== null && AI_CONTEXT_SIZES.includes(size) ? size : null;
    set({ aiV3ContextSize: normalized });
    void persistUiSettings({ aiV3ContextSize: normalized });
  },
  setAiStatusMessage: (message) => {
    set({ aiStatusMessage: message });
  },
  setAiPersistChats: (enabled) => {
    set({ aiPersistChats: enabled });
    void persistUiSettings({ aiPersistChats: enabled });
  },
  setAiChatHistoryLimit: (limit) => {
    set({ aiChatHistoryLimit: limit });
    void persistUiSettings({ aiChatHistoryLimit: limit });
  },
  setAiTemperature: (temp) => {
    set({ aiTemperature: temp });
    void persistUiSettings({ aiTemperature: temp });
  },
  setAiSystemPrompt: (prompt) => {
    set({ aiSystemPrompt: prompt });
    void persistUiSettings({ aiSystemPrompt: prompt });
  },
  setAiThinkingEnabled: (enabled) => {
    set({ aiThinkingEnabled: enabled });
    void persistUiSettings({ aiThinkingEnabled: enabled });
  },
  setAiTranslateTargetLanguage: (language) => {
    set({ aiTranslateTargetLanguage: language });
    void persistUiSettings({ aiTranslateTargetLanguage: language });
  },
  setAiRagRerankEnabled: (enabled) => {
    set({ aiRagRerankEnabled: enabled });
    void persistUiSettings({ aiRagRerankEnabled: enabled });
  },
  setAiRagEmbedderId: (embedderId) => {
    set({ aiRagEmbedderId: embedderId });
    void persistUiSettings({ aiRagEmbedderId: embedderId });
  },

  setSubjectDatabases: (dbs) => {
    set({ subjectDatabases: dbs });
  },
  setActiveChatDb: (db) => {
    set({ activeChatDb: db });
  },
  setActiveChatGrade: (grade) => {
    set({ activeChatGrade: grade });
  },
  setActiveChatTopic: (topic) => {
    set({ activeChatTopic: topic });
  },
  setActiveChatFile: (file) => {
    set({ activeChatFile: file });
  },
  setChatContextBudget: (budget) => {
    set({ chatContextBudget: budget });
  },
});
