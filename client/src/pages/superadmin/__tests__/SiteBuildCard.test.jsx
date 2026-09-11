import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import SiteBuildCard from '../SiteBuildCard.jsx';
import * as cmsApi from '../../../api/cms.js';

vi.mock('../../../api/cms.js');

describe('SiteBuildCard', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    cmsApi.listReleases.mockResolvedValue({ releases: [{ name: '20260910-120000', current: true }] });
  });

  test('a failed build says the site is still serving the previous version', async () => {
    // The dangerous failure is a writer believing their post is live when it
    // is not, so this wording is the point of the component.
    cmsApi.getLatestBuild.mockResolvedValue({
      build: { _id: 'b1', status: 'failed', log: 'Error: boom', finishedAt: new Date().toISOString() },
    });
    render(<SiteBuildCard canPublish={true} />);
    expect(await screen.findByText(/still showing the previous version/i)).toBeInTheDocument();
  });

  test('a running build is reported as in progress', async () => {
    cmsApi.getLatestBuild.mockResolvedValue({ build: { _id: 'b1', status: 'running' } });
    render(<SiteBuildCard canPublish={true} />);
    expect(await screen.findByText(/building/i)).toBeInTheDocument();
  });

  test('a succeeded build reports the site is up to date', async () => {
    cmsApi.getLatestBuild.mockResolvedValue({
      build: { _id: 'b1', status: 'succeeded', finishedAt: new Date().toISOString() },
    });
    render(<SiteBuildCard canPublish={true} />);
    expect(await screen.findByText(/up to date/i)).toBeInTheDocument();
  });

  test('no builds yet is not an error state', async () => {
    cmsApi.getLatestBuild.mockResolvedValue({ build: null });
    render(<SiteBuildCard canPublish={true} />);
    expect(await screen.findByText(/no builds yet/i)).toBeInTheDocument();
  });

  test('rolling back asks for confirmation first', async () => {
    cmsApi.getLatestBuild.mockResolvedValue({ build: { _id: 'b1', status: 'succeeded' } });
    cmsApi.listReleases.mockResolvedValue({
      releases: [{ name: '20260910-120000', current: true }, { name: '20260909-090000', current: false }],
    });
    cmsApi.rollbackTo.mockResolvedValue({ release: { name: '20260909-090000' } });

    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<SiteBuildCard canPublish={true} />);
    await userEvent.click(await screen.findByRole('button', { name: /roll back to 20260909-090000/i }));
    expect(confirmSpy).toHaveBeenCalled();
    expect(cmsApi.rollbackTo).not.toHaveBeenCalled();

    confirmSpy.mockReturnValue(true);
    await userEvent.click(screen.getByRole('button', { name: /roll back to 20260909-090000/i }));
    await waitFor(() => expect(cmsApi.rollbackTo).toHaveBeenCalledWith('20260909-090000'));
  });

  test('the live release offers no rollback button', async () => {
    cmsApi.getLatestBuild.mockResolvedValue({ build: { _id: 'b1', status: 'succeeded' } });
    render(<SiteBuildCard canPublish={true} />);
    await screen.findByText(/up to date/i);
    expect(screen.queryByRole('button', { name: /roll back to 20260910-120000/i })).not.toBeInTheDocument();
  });

  // --- addendum §1: a rollback can be refused with 409 ---

  test('a rollback rejected with 409 shows the in-progress message and leaves the live release as live', async () => {
    cmsApi.getLatestBuild.mockResolvedValue({ build: { _id: 'b1', status: 'succeeded' } });
    cmsApi.listReleases.mockResolvedValue({
      releases: [{ name: '20260910-120000', current: true }, { name: '20260909-090000', current: false }],
    });
    cmsApi.rollbackTo.mockRejectedValue({ response: { status: 409, data: { error: 'lease held' } } });
    vi.spyOn(window, 'confirm').mockReturnValue(true);

    render(<SiteBuildCard canPublish={true} />);
    await userEvent.click(await screen.findByRole('button', { name: /roll back to 20260909-090000/i }));

    expect(await screen.findByText(/another publish or rollback is in progress/i)).toBeInTheDocument();
    expect(screen.getByText(/20260910-120000/)).toBeInTheDocument();
    expect(screen.getByText(/— live/)).toBeInTheDocument();
  });

  test('a rollback rejected with a non-409 error shows a failure message and leaves the live release as live', async () => {
    cmsApi.getLatestBuild.mockResolvedValue({ build: { _id: 'b1', status: 'succeeded' } });
    cmsApi.listReleases.mockResolvedValue({
      releases: [{ name: '20260910-120000', current: true }, { name: '20260909-090000', current: false }],
    });
    cmsApi.rollbackTo.mockRejectedValue({ response: { status: 500, data: { error: 'disk full' } } });
    vi.spyOn(window, 'confirm').mockReturnValue(true);

    render(<SiteBuildCard canPublish={true} />);
    await userEvent.click(await screen.findByRole('button', { name: /roll back to 20260909-090000/i }));

    expect(await screen.findByText(/disk full/i)).toBeInTheDocument();
    expect(screen.getByText(/20260910-120000/)).toBeInTheDocument();
    expect(screen.getByText(/— live/)).toBeInTheDocument();
  });

  // --- addendum §2: say what a rollback during a build means ---

  test('a running build shows the supersede note and leaves rollback buttons enabled', async () => {
    cmsApi.getLatestBuild.mockResolvedValue({ build: { _id: 'b1', status: 'running' } });
    cmsApi.listReleases.mockResolvedValue({
      releases: [{ name: '20260910-120000', current: true }, { name: '20260909-090000', current: false }],
    });

    render(<SiteBuildCard canPublish={true} />);
    expect(await screen.findByText(/a rollback now will be replaced when it finishes/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /roll back to 20260909-090000/i })).toBeEnabled();
  });

  // --- addendum §3: only editors see rollback controls ---

  test('with canPublish=false, no rollback button renders but releases and the live marker still do', async () => {
    cmsApi.getLatestBuild.mockResolvedValue({ build: { _id: 'b1', status: 'succeeded' } });
    cmsApi.listReleases.mockResolvedValue({
      releases: [{ name: '20260910-120000', current: true }, { name: '20260909-090000', current: false }],
    });

    render(<SiteBuildCard canPublish={false} />);
    expect(await screen.findByText(/20260909-090000/)).toBeInTheDocument();
    expect(screen.getByText(/— live/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /roll back to/i })).not.toBeInTheDocument();
  });

  test('with canPublish=false and a running build, the supersede note is hidden', async () => {
    cmsApi.getLatestBuild.mockResolvedValue({ build: { _id: 'b1', status: 'running' } });
    render(<SiteBuildCard canPublish={false} />);
    await screen.findByText(/building/i);
    expect(screen.queryByText(/a rollback now will be replaced when it finishes/i)).not.toBeInTheDocument();
  });

  // --- final review: a failed load must not leave the card spinning forever ---

  test('a first-load failure says build status could not be loaded, not "Checking…" forever', async () => {
    cmsApi.getLatestBuild.mockRejectedValue(new Error('Network Error'));
    render(<SiteBuildCard canPublish={true} />);
    expect(await screen.findByText(/could not load build status/i)).toBeInTheDocument();
    expect(screen.queryByText(/checking build status/i)).not.toBeInTheDocument();
  });

  test('"Try again" after a failed first load recovers once the API answers', async () => {
    cmsApi.getLatestBuild.mockRejectedValueOnce(new Error('Network Error'));
    cmsApi.getLatestBuild.mockResolvedValue({ build: { _id: 'b1', status: 'succeeded' } });
    render(<SiteBuildCard canPublish={true} />);
    await userEvent.click(await screen.findByRole('button', { name: /try again/i }));
    expect(await screen.findByText(/up to date/i)).toBeInTheDocument();
    expect(screen.queryByText(/could not load build status/i)).not.toBeInTheDocument();
  });

  test('a poll that fails mid-build keeps the last known state and shows one quiet note', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      cmsApi.getLatestBuild.mockResolvedValueOnce({ build: { _id: 'b1', status: 'running' } });
      cmsApi.getLatestBuild.mockRejectedValue(new Error('Network Error'));
      render(<SiteBuildCard canPublish={true} />);
      expect(await screen.findByText(/building the site/i)).toBeInTheDocument();

      await vi.advanceTimersByTimeAsync(5000);
      await vi.advanceTimersByTimeAsync(5000);

      expect(await screen.findByText(/could not refresh build status/i)).toBeInTheDocument();
      expect(screen.getAllByText(/could not refresh build status/i)).toHaveLength(1);
      expect(screen.getByText(/building the site/i)).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  test('a missing canPublish prop defaults to false (no rollback buttons)', async () => {
    cmsApi.getLatestBuild.mockResolvedValue({ build: { _id: 'b1', status: 'succeeded' } });
    cmsApi.listReleases.mockResolvedValue({
      releases: [{ name: '20260910-120000', current: true }, { name: '20260909-090000', current: false }],
    });
    render(<SiteBuildCard />);
    await screen.findByText(/20260909-090000/);
    expect(screen.queryByRole('button', { name: /roll back to/i })).not.toBeInTheDocument();
  });

  test('a failed preview is reported as the preview\'s, never as the live site\'s', async () => {
    cmsApi.getLatestBuild.mockResolvedValue({ build: { _id: 'b1', status: 'succeeded' }, preview: { _id: 'p1', status: 'failed' } });
    render(<SiteBuildCard canPublish={true} />);
    expect(await screen.findByText(/preview site: its last build failed/i)).toBeInTheDocument();
    expect(screen.getByText(/site is up to date/i)).toBeInTheDocument();
    expect(screen.queryByText(/still showing the previous version/i)).toBeNull();
  });

  test('no preview build yet means no preview line', async () => {
    cmsApi.getLatestBuild.mockResolvedValue({ build: { _id: 'b1', status: 'succeeded' }, preview: null });
    render(<SiteBuildCard canPublish={true} />);
    await screen.findByText(/site is up to date/i);
    expect(screen.queryByText(/preview site/i)).toBeNull();
  });
});
