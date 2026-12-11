import { describe, expect, it } from 'bun:test';
import { graphqlCall, pagedRestCall, restAnswer, restCall } from '../../go-public/github';

describe('The audit stays read-only', () => {
  const onlyQueries = 'the go-public audit sends only GraphQL queries';

  it('builds a REST call as a GET', () => {
    const call = restCall('repos/ada/ripple');

    expect(call).toEqual(['gh', 'api', '--method', 'GET', 'repos/ada/ripple']);
  });

  it('builds a paged REST call as a GET', () => {
    const call = pagedRestCall('repos/ada/ripple/issues?state=all');

    expect(call).toEqual([
      'gh',
      'api',
      '--method',
      'GET',
      '--paginate',
      '--slurp',
      'repos/ada/ripple/issues?state=all',
    ]);
  });

  it('sends a GraphQL query, strings as strings and numbers as numbers', () => {
    const query =
      'query($name: String!, $first: Int!) { repository(owner: "ada", name: $name) { id } }';

    const call = graphqlCall(query, { name: '2048', first: 50 });

    expect(call).toEqual([
      'gh',
      'api',
      'graphql',
      '-f',
      `query=${query}`,
      '-f',
      'name=2048',
      '-F',
      'first=50',
    ]);
  });

  it('leaves out a variable with no value', () => {
    const query = 'query($after: String) { viewer { login } }';

    const call = graphqlCall(query, { after: undefined });

    expect(call).toEqual(['gh', 'api', 'graphql', '-f', `query=${query}`]);
  });

  it('refuses a mutation', () => {
    const mutation = 'mutation { deleteIssue(input: { issueId: "x" }) { clientMutationId } }';

    const call = () => graphqlCall(mutation, {});

    expect(call).toThrow(onlyQueries);
  });

  it('refuses a mutation after a query', () => {
    const document =
      'query A { viewer { login } } mutation B { deleteIssue(input: { issueId: "x" }) { clientMutationId } }';

    const call = () => graphqlCall(document, {});

    expect(call).toThrow(onlyQueries);
  });

  it('refuses a subscription', () => {
    const document = 'subscription { x }';

    const call = () => graphqlCall(document, {});

    expect(call).toThrow(onlyQueries);
  });

  it('refuses a variable that would pick another operation', () => {
    const query = 'query { viewer { login } }';

    const call = () => graphqlCall(query, { operationName: 'B' });

    expect(call).toThrow(onlyQueries);
  });

  it('refuses a subscription after a query', () => {
    const document = 'query A { viewer { login } } subscription B { x }';

    const call = () => graphqlCall(document, {});

    expect(call).toThrow(onlyQueries);
  });

  it('refuses a document that does not open with query', () => {
    const document = '{ viewer { login } }';

    const call = () => graphqlCall(document, {});

    expect(call).toThrow(onlyQueries);
  });
});

describe('restAnswer', () => {
  it('reads a success as a present value', () => {
    const answer = restAnswer('repos/ada/ripple', { exitCode: 0, stdout: '{"private":true}' });

    expect(answer).toEqual({ present: true, body: { private: true } });
  });

  it('reads an empty success, such as 204, as present with no body', () => {
    const answer = restAnswer('repos/ada/ripple/vulnerability-alerts', { exitCode: 0, stdout: '' });

    expect(answer).toEqual({ present: true, body: null });
  });

  it('reads a 404 as absent', () => {
    const notFound = '{"message":"Not Found","status":"404"}';

    const answer = restAnswer('repos/acme/plans', { exitCode: 1, stdout: notFound });

    expect(answer).toEqual({ present: false });
  });

  it('refuses any other failure, such as a rate limit', () => {
    const limited = '{"message":"API rate limit exceeded","status":"403"}';

    const answer = () => restAnswer('repos/acme/plans', { exitCode: 1, stdout: limited });

    expect(answer).toThrow('GET repos/acme/plans failed: API rate limit exceeded (403)');
  });

  it('refuses a failure with no answer, such as a network error', () => {
    const answer = () => restAnswer('repos/acme/plans', { exitCode: 1, stdout: '' });

    expect(answer).toThrow('GET repos/acme/plans failed: no answer');
  });
});
