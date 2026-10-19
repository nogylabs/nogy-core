export type PriorityOptionDto = {
  id: string;
  key: string;
  name: string;
  color: string | null;
  weight: number;
  isDefault: boolean;
};

export type PrioritySchemePutOptionInput = {
  id?: string;
  key?: string;
  name: string;
  color?: string | null;
  weight: number;
  isDefault?: boolean;
};

export type PriorityRemapInput = {
  fromOptionId: string;
  toOptionId: string;
};

export type PriorityOptionUsageDto = {
  optionId: string;
  activityCount: number;
};

export type PrioritySchemePutBody = {
  options: PrioritySchemePutOptionInput[];
  remaps?: PriorityRemapInput[];
};

export type PrioritySchemeGetResponse = {
  success: true;
  mode: 'DEFAULTS' | 'CUSTOM';
  schemeId: string | null;
  options: PriorityOptionDto[];
};
