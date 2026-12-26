import { MockedProvider, type MockedResponse } from '@apollo/client/testing';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { SILAGE_FARM_QUERY, SILAGE_PLAN_QUERY } from '../src/graphql/silage';
import { SilagePage } from '../src/pages/SilagePage';
import { routerFuture } from '../src/routerFuture';

const farm: MockedResponse = {
  request: { query: SILAGE_FARM_QUERY, variables: { farmId: 'f1' } },
  result: {
    data: {
      farm: {
        __typename: 'Farm',
        id: 'f1',
        name: 'Hill Farm',
        myRole: 'OWNER',
        fields: [{ __typename: 'Field', id: 'fd1', name: 'Long Meadow' }],
      },
    },
  },
};

const CUT = {
  crop: 'CLAMP',
  swath: 'SPREAD',
  startingDryMatterPct: 18,
  freshYieldTPerHa: 25,
  mowHour: 10,
};

function window_(overrides: Record<string, unknown> = {}) {
  return {
    __typename: 'SilageWindow',
    mowDate: '2026-06-01',
    mowHour: 10,
    verdict: 'GOOD',
    readyAfterHours: 10,
    readyAt: '2026-06-01T20:00',
    tooDryAfterHours: 18,
    maxWiltHours: 24,
    waterToRemoveMm: 0.8929,
    dryingAvailableMm: 1.6,
    limitedBy: 'PLANT',
    rainOnSwathMm: 0,
    rainBeforeMowMm: 0,
    projectedDryMatterPct: 28.4,
    reason: 'Ready at about 28.4% dry matter 10 hours after mowing, inside the 28–32% band',
    ...overrides,
  };
}

function plan(
  windows: Array<Record<string, unknown>>,
  variables: Record<string, unknown> = { farmId: 'f1', fieldId: null, input: CUT },
  overrides: Record<string, unknown> = {},
): MockedResponse {
  return {
    request: { query: SILAGE_PLAN_QUERY, variables },
    result: {
      data: {
        silagePlan: {
          __typename: 'SilagePlan',
          fieldId: null,
          fieldName: null,
          generatedAt: '2026-06-01T06:00:00.000Z',
          crop: 'CLAMP',
          swath: 'SPREAD',
          band: { __typename: 'DryMatterBand', min: 28, max: 32 },
          maxWiltHours: 24,
          best: windows.length
            ? { __typename: 'SilageWindow', mowDate: windows[0]!.mowDate }
            : null,
          windows,
          ...overrides,
        },
      },
    },
  };
}

function renderWith(mocks: MockedResponse[]) {
  return render(
    <MockedProvider mocks={mocks}>
      <MemoryRouter initialEntries={['/farms/f1/silage']} future={routerFuture}>
        <Routes>
          <Route path="/farms/:id/silage" element={<SilagePage />} />
        </Routes>
      </MemoryRouter>
    </MockedProvider>,
  );
}

describe('SilagePage (v4.3)', () => {
  it('shows a loading state, then the best mowing day and the window table', async () => {
    renderWith([farm, plan([window_()])]);
    expect(screen.getByText(/loading the farm/i)).toBeInTheDocument();

    expect(await screen.findByRole('heading', { name: /when can we cut/i })).toBeInTheDocument();
    expect(await screen.findByText(/best day to mow/i)).toBeInTheDocument();

    const table = await screen.findByRole('table');
    const row = within(table).getAllByRole('row')[1]!;
    expect(within(row).getByText('Good')).toBeInTheDocument();
    expect(within(row).getByText('28.4%')).toBeInTheDocument();
    expect(within(row).getByText(/inside the 28–32% band/)).toBeInTheDocument();
    expect(within(row).getByText(/\(10 h\)/)).toBeInTheDocument();
  });

  it('says plainly when no day in the forecast works', async () => {
    renderWith([
      farm,
      plan([
        window_({
          verdict: 'POOR',
          readyAfterHours: null,
          readyAt: null,
          tooDryAfterHours: null,
          projectedDryMatterPct: 21.2,
          reason: 'Only reaches 21.2% dry matter in 24 hours, short of the 28% needed',
        }),
      ]),
    ]);
    expect(
      await screen.findByText(/nothing in the forecast gets the grass to target/i),
    ).toBeVisible();
    const table = await screen.findByRole('table');
    expect(within(table).getByText('No')).toBeInTheDocument();
    expect(within(table).getByText(/not in 24 h/i)).toBeInTheDocument();
  });

  it('has something to say when the forecast is too short for a window', async () => {
    renderWith([farm, plan([])]);
    expect(await screen.findByText(/does not reach far enough ahead/i)).toBeVisible();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('reports an error from the server rather than an empty page', async () => {
    renderWith([
      farm,
      {
        request: {
          query: SILAGE_PLAN_QUERY,
          variables: { farmId: 'f1', fieldId: null, input: CUT },
        },
        error: new Error('Weather forecast is unavailable right now. Please try again.'),
      },
    ]);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/weather forecast is unavailable/i);
  });

  it('asks again for bales when the crop is changed', async () => {
    const bales = plan(
      [window_({ projectedDryMatterPct: 36.2 })],
      {
        farmId: 'f1',
        fieldId: null,
        input: { ...CUT, crop: 'BALE' },
      },
      { crop: 'BALE', band: { __typename: 'DryMatterBand', min: 35, max: 45 }, maxWiltHours: 48 },
    );
    renderWith([farm, plan([window_()]), bales]);

    await screen.findByRole('table');
    await userEvent.selectOptions(screen.getByLabelText(/cutting for/i), 'BALE');
    await waitFor(() => expect(screen.getByText('35–45%')).toBeInTheDocument());
    expect(screen.getByText(/wilt no longer than 48 hours/i)).toBeInTheDocument();
  });

  it('asks for one field when a field is picked', async () => {
    const field = plan(
      [window_()],
      { farmId: 'f1', fieldId: 'fd1', input: CUT },
      {
        fieldId: 'fd1',
        fieldName: 'Long Meadow',
      },
    );
    renderWith([farm, plan([window_()]), field]);

    await screen.findByRole('table');
    await userEvent.selectOptions(screen.getByLabelText(/^field$/i), 'fd1');
    await waitFor(() => expect(screen.getByText(/at Long Meadow/)).toBeInTheDocument());
  });

  it('says which figures are ours and which came from a source', async () => {
    renderWith([farm, plan([window_()])]);
    await screen.findByRole('table');
    expect(screen.getByText(/are our own assumptions/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /AHDB/ })).toHaveAttribute(
      'href',
      expect.stringContaining('ahdb.org.uk'),
    );
    expect(screen.getByRole('note')).toHaveTextContent(/not advice on when to cut/i);
  });

  it('tells the farmer the standing dry matter matters more than the weather', async () => {
    renderWith([farm, plan([window_()])]);
    const input = await screen.findByLabelText(/standing dry matter/i);
    expect(input).toHaveAccessibleDescription(/test it before cutting/i);
  });
});
