import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateRubricScore,
  formatCountdown,
  generateICalendar,
  generateRubricExportJSON,
  computeSlurmCapacity,
} from './academic-engine.ts';
import type { RubricCheckItem, AssignmentMilestone } from '../types.ts';

test('calculateRubricScore computes points and completion percentage accurately', () => {
  const checklist: RubricCheckItem[] = [
    {
      id: 'c1',
      label: 'Leader Election, Election Timers & Heartbeats',
      earnedPts: 30,
      maxPts: 30,
      checked: true,
      statusText: '30/30 pts (Verified)',
      statusTone: 'emerald',
    },
    {
      id: 'c2',
      label: 'Log Replication, AppendEntries RPC & Disk Persistence',
      earnedPts: 0,
      maxPts: 40,
      checked: false,
      statusText: '40 pts • In Progress',
      statusTone: 'amber',
    },
    {
      id: 'c3',
      label: 'Client RPC Interface, Linearizability & Jepsen Partitions',
      earnedPts: 0,
      maxPts: 30,
      checked: false,
      statusText: '30 pts • Pending',
      statusTone: 'muted',
    },
  ];

  const score1 = calculateRubricScore(checklist);
  assert.equal(score1.earned, 30);
  assert.equal(score1.max, 100);
  assert.equal(score1.percentage, 30);
  assert.equal(score1.completedCount, 1);
  assert.equal(score1.totalCount, 3);

  // Check off item 2
  checklist[1].checked = true;
  const score2 = calculateRubricScore(checklist);
  assert.equal(score2.earned, 70);
  assert.equal(score2.percentage, 70);
  assert.equal(score2.completedCount, 2);
});

test('formatCountdown formats remaining days and hours', () => {
  const baseTime = new Date('2025-04-15T10:00:00Z');
  const futureTarget = '2025-04-18T23:59:59Z';
  const countdown = formatCountdown(futureTarget, baseTime);
  assert.match(countdown, /3 days, 13 hours remaining|3 days, 14 hours remaining/);

  const pastTarget = '2025-04-10T10:00:00Z';
  assert.equal(formatCountdown(pastTarget, baseTime), 'Deadline passed');
});

test('generateICalendar produces valid RFC 5545 format', () => {
  const assignments: AssignmentMilestone[] = [
    {
      id: 'cs162-p4',
      courseCode: 'CS 162',
      courseCategory: 'Distributed Systems',
      title: 'Project 4: Distributed KV Store (Raft Consensus)',
      dueDateISO: '2025-04-18T23:59:59Z',
      timeRemaining: '3 days, 14 hours remaining',
    },
  ];

  const ics = generateICalendar(assignments);
  assert.ok(ics.includes('BEGIN:VCALENDAR'));
  assert.ok(ics.includes('SUMMARY:[CS 162] Project 4: Distributed KV Store (Raft Consensus)'));
  assert.ok(ics.includes('END:VCALENDAR'));
});

test('generateRubricExportJSON outputs valid JSON schema', () => {
  const assignments: AssignmentMilestone[] = [
    {
      id: 'cs189-hw5',
      courseCode: 'CS 189',
      courseCategory: 'Deep Learning',
      title: 'Homework 5: PyTorch ResNet & Grad-CAM Saliency',
      dueDateISO: '2025-04-22T20:00:00Z',
      timeRemaining: '7 days remaining',
    },
  ];

  const jsonStr = generateRubricExportJSON(assignments);
  const parsed = JSON.parse(jsonStr);
  assert.equal(parsed.schemaVersion, '2.4.0');
  assert.equal(parsed.assignments.length, 1);
  assert.equal(parsed.assignments[0].courseCode, 'CS 189');
});

test('computeSlurmCapacity calculates allocation accurately', () => {
  const result = computeSlurmCapacity(4, 2);
  assert.equal(result.percent, 50);
  assert.equal(result.available, 2);
  assert.ok(result.statusText.includes('2/4 GPUs allocated'));
});
