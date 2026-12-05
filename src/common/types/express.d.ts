declare global {
  namespace Express {
    interface Request {
      user?: {
        id: string;
        roles: string[];
        permissions: string[];
      };
      parsedQuery?: Record<string, unknown>;
    }
  }
}

export {};
