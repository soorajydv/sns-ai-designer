declare namespace Express {
  interface Request {
    identity?: {
      userId: string;
      organizationId: string;
      customerId?: string;
      role: 'customer' | 'admin' | 'designer';
    };
  }
}
