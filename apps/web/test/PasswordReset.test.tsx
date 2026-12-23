import { MockedProvider, type MockedResponse } from '@apollo/client/testing';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { ME_QUERY, REQUEST_PASSWORD_RESET, RESET_PASSWORD } from '../src/graphql/auth';
import { ForgotPasswordPage } from '../src/pages/ForgotPasswordPage';
import { ResetPasswordPage } from '../src/pages/ResetPasswordPage';
import { routerFuture } from '../src/routerFuture';

function Address() {
  const { pathname, hash } = useLocation();
  return <p data-testid="address">{pathname + hash}</p>;
}

function renderAt(url: string, mocks: MockedResponse[] = []) {
  return render(
    <MockedProvider mocks={mocks}>
      <MemoryRouter initialEntries={[url]} future={routerFuture}>
        <Address />
        <Routes>
          <Route path="/forgot-password" element={<ForgotPasswordPage />} />
          <Route path="/reset-password" element={<ResetPasswordPage />} />
        </Routes>
      </MemoryRouter>
    </MockedProvider>,
  );
}

const password = 'a brand new password';
const resetRequest = { query: RESET_PASSWORD, variables: { token: 'abc', password } };

async function choose(value: string) {
  await userEvent.type(screen.getByLabelText('New password'), value);
  await userEvent.click(screen.getByRole('button', { name: 'Change password' }));
}

describe('asking for a reset link (A108)', () => {
  const ask = { query: REQUEST_PASSWORD_RESET, variables: { email: 'ann@example.com' } };

  async function send() {
    await userEvent.type(screen.getByLabelText('Email'), ' ann@example.com');
    await userEvent.click(screen.getByRole('button', { name: 'Email me a link' }));
  }

  it('says to check the inbox, without saying whether there is an account', async () => {
    renderAt('/forgot-password', [
      { request: ask, result: { data: { requestPasswordReset: true } } },
    ]);
    await send();
    expect(await screen.findByRole('status')).toHaveTextContent(
      'If ann@example.com has a Bellwether account',
    );
  });

  it('shows when there have been too many', async () => {
    renderAt('/forgot-password', [
      {
        request: ask,
        result: { errors: [{ message: 'Too many attempts. Try again in 12 minutes.' }] },
      },
    ]);
    await send();
    expect(await screen.findByRole('alert')).toHaveTextContent('Try again in 12 minutes');
  });
});

describe('choosing a new password (A108)', () => {
  it('takes the token out of the address, then uses it', async () => {
    renderAt('/reset-password#token=abc', [
      { request: resetRequest, result: { data: { resetPassword: true } } },
      { request: { query: ME_QUERY }, result: { data: { me: null } } },
    ]);
    expect(screen.getByTestId('address')).toHaveTextContent(/^\/reset-password$/);
    await choose(password);
    expect(await screen.findByRole('heading', { name: 'Password changed' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Log in' })).toHaveAttribute('href', '/login');
  });

  it('checks the length before using up the link', async () => {
    renderAt('/reset-password#token=abc');
    await choose('short');
    expect(screen.getByRole('alert')).toHaveTextContent('at least 10 characters');
  });

  it('offers a new link when this one has been used', async () => {
    renderAt('/reset-password#token=abc', [
      {
        request: resetRequest,
        result: { errors: [{ message: 'This link has expired or has already been used.' }] },
      },
    ]);
    await choose(password);
    expect(await screen.findByRole('alert')).toHaveTextContent('already been used');
    expect(screen.getByRole('link', { name: 'Ask for a new link' })).toHaveAttribute(
      'href',
      '/forgot-password',
    );
  });

  it('explains a link with no token', () => {
    renderAt('/reset-password');
    expect(screen.getByRole('heading', { name: /isn’t complete/ })).toBeInTheDocument();
  });
});
