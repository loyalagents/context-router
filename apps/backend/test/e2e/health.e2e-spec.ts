import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createTestApp, createTestUser } from '../setup/test-app';

describe('Health (e2e)', () => {
  let app: INestApplication;
  let setTestUser: (user: any) => void;

  beforeAll(async () => {
    const testApp = await createTestApp();
    app = testApp.app;
    setTestUser = testApp.setTestUser;
  });

  beforeEach(async () => {
    // Create fresh user after resetDb()
    const user = await createTestUser();
    setTestUser(user);
  });

  afterAll(async () => {
    const server = app.getHttpServer();
    await app.close();
    expect(server.listening).toBe(false);
  });

  it('keeps one loopback listener across health and MCP requests', async () => {
    const server = app.getHttpServer();
    const initial = server.address();
    expect(server.listening).toBe(true);
    expect(initial).toMatchObject({ address: '127.0.0.1' });
    expect(initial.port).toBeGreaterThan(0);

    await request(server).get('/health').expect(200);
    expect(server.address()).toEqual(initial);
    await request(server).get('/mcp').expect(405);
    expect(server.address()).toEqual(initial);
  });

  describe('GET /health', () => {
    it('should return status ok', async () => {
      const response = await request(app.getHttpServer())
        .get('/health')
        .expect(200);

      expect(response.body).toMatchObject({
        status: 'ok',
      });
      expect(response.body.timestamp).toBeDefined();
    });
  });
});
