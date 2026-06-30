import { api } from '@/lib/api';

export type CrmTaskStatus = 'OPEN' | 'DONE' | 'CANCELED';
export type CrmTaskPriority = 'LOW' | 'MEDIUM' | 'HIGH';

export interface TaskUser {
  id: string;
  name: string;
  email: string;
  avatarUrl: string | null;
}

export interface CrmTask {
  id: string;
  organizationId: string;
  cardId: string;
  contactId: string | null;
  conversationId: string | null;
  title: string;
  description: string | null;
  dueAt: string;
  status: CrmTaskStatus;
  priority: CrmTaskPriority;
  assignedToId: string;
  createdById: string;
  completedAt: string | null;
  canceledAt: string | null;
  createdAt: string;
  updatedAt: string;
  assignedTo?: TaskUser;
  createdBy?: TaskUser;
  contact?: {
    id: string;
    name: string | null;
    phone: string | null;
    avatarUrl: string | null;
  } | null;
  conversation?: {
    id: string;
    status: string;
    channelId: string;
    channel?: {
      id: string;
      name: string;
      type: string;
    };
  } | null;
  card?: {
    id: string;
    title: string;
    pipelineId: string;
    stageId: string;
    status: string;
    value: string | number | null;
    currency: string;
    pipeline?: {
      id: string;
      name: string;
      color: string | null;
      icon: string | null;
    };
    stage?: {
      id: string;
      name: string;
      color: string | null;
      type: string;
    };
    contact?: {
      id: string;
      name: string | null;
      phone: string | null;
      avatarUrl: string | null;
    } | null;
  };
}

export interface TasksDashboard {
  overdue: CrmTask[];
  today: CrmTask[];
  upcoming: CrmTask[];
  counts: {
    overdue: number;
    today: number;
    upcoming: number;
  };
  window: {
    start: string;
    end: string;
  };
}

export interface ListTasksParams {
  cardId?: string;
  assignedToId?: string;
  mine?: boolean;
  status?: CrmTaskStatus | 'ALL';
  priority?: CrmTaskPriority;
  pipelineId?: string;
  stageId?: string;
  bucket?: 'overdue' | 'today' | 'upcoming';
  from?: string;
  to?: string;
  limit?: number;
}

export interface CreateTaskInput {
  title: string;
  description?: string | null;
  cardId: string;
  dueAt: string;
  assignedToId: string;
  priority?: CrmTaskPriority;
}

export type UpdateTaskInput = Partial<
  Pick<
    CreateTaskInput,
    'title' | 'description' | 'dueAt' | 'assignedToId' | 'priority'
  >
> & {
  status?: CrmTaskStatus;
};

function cleanParams(params?: ListTasksParams) {
  if (!params) return undefined;
  return {
    ...params,
    mine: params.mine === undefined ? undefined : String(params.mine),
  };
}

export const tasksService = {
  async list(params?: ListTasksParams): Promise<CrmTask[]> {
    const { data } = await api.get('/tasks', { params: cleanParams(params) });
    return data.data ?? data;
  },

  async dashboard(params?: Pick<ListTasksParams, 'mine'>): Promise<TasksDashboard> {
    const { data } = await api.get('/tasks/dashboard', {
      params: cleanParams(params),
    });
    return data.data ?? data;
  },

  async create(input: CreateTaskInput): Promise<CrmTask> {
    const { data } = await api.post('/tasks', input);
    return data.data ?? data;
  },

  async update(id: string, input: UpdateTaskInput): Promise<CrmTask> {
    const { data } = await api.patch(`/tasks/${id}`, input);
    return data.data ?? data;
  },

  async complete(id: string): Promise<CrmTask> {
    const { data } = await api.post(`/tasks/${id}/complete`);
    return data.data ?? data;
  },

  async cancel(id: string): Promise<CrmTask> {
    const { data } = await api.post(`/tasks/${id}/cancel`);
    return data.data ?? data;
  },

  async remove(id: string): Promise<void> {
    await api.delete(`/tasks/${id}`);
  },
};
