import React from 'react';
import { FinanceApp } from '@frontend/components/layout/FinanceApp';
import { getAuthenticatedContext, getFinanceSnapshot, isSignupDisabled } from '@backend/db/service';

export const dynamic = 'force-dynamic';

export default async function HomePage() {
  const ctx = await getAuthenticatedContext();
  const snapshot = ctx ? await getFinanceSnapshot(ctx) : null;
  return <FinanceApp initialSnapshot={snapshot} signupDisabled={isSignupDisabled()} />;
}
