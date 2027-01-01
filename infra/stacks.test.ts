import { readFileSync } from 'node:fs';
import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { Code } from 'aws-cdk-lib/aws-lambda';
import { describe, expect, test } from 'vitest';
import { DataStack } from './data-stack.ts';
import { StatefulStack, type StatefulStackProps } from './stateful-stack.ts';
import { StatelessStack } from './stateless-stack.ts';

// AWS's documentation account ID, so tests never touch or reveal a real account
const env = { account: '123456789012', region: 'us-west-2' };

// Same feature flags as a real deploy, otherwise the templates would differ
const { context: featureFlags } = JSON.parse(
  readFileSync(new URL('../cdk.json', import.meta.url), 'utf8'),
);

function synthesize(props: Pick<StatefulStackProps, 'instanceClass'> = {}) {
  const app = new App({
    analyticsReporting: false,
    context: {
      ...featureFlags,
      // Stands in for the lookup CDK would otherwise make against AWS
      [`availability-zones:account=${env.account}:region=${env.region}`]: [
        'us-west-2a',
        'us-west-2b',
        'us-west-2c',
      ],
    },
  });
  const data = new DataStack(app, 'Data', { env });
  const stateful = new StatefulStack(app, 'Stateful', { env, dataBucket: data.bucket, ...props });
  const stateless = new StatelessStack(app, 'Stateless', {
    env,
    vpc: stateful.vpc,
    clusterSecurityGroup: stateful.clusterSecurityGroup,
    cluster: stateful.cluster,
    loadRole: stateful.loadRole,
    dataBucket: data.bucket,
    apiCode: Code.fromInline('export const handler = () => "api"'),
    loaderCode: Code.fromInline('export const handler = () => "loader"'),
  });
  return {
    data,
    dataTemplate: Template.fromStack(data),
    stateful,
    stateless,
    statefulTemplate: Template.fromStack(stateful),
    statelessTemplate: Template.fromStack(stateless),
  };
}

const { data, dataTemplate, stateful, stateless, statefulTemplate, statelessTemplate } =
  synthesize();

/** Asset hashes change with CDK upgrades, not with our infrastructure. */
const snapshotOf = (template: Template) =>
  JSON.parse(JSON.stringify(template.toJSON()).replace(/\b[0-9a-f]{64}\b/g, '<asset-hash>'));

describe('data stack', () => {
  test('matches the template snapshot', () => {
    expect(snapshotOf(dataTemplate)).toMatchSnapshot();
  });

  test('keeps a private bucket that outlives the stack', () => {
    dataTemplate.hasResource('AWS::S3::Bucket', {
      DeletionPolicy: 'Retain',
      Properties: {
        PublicAccessBlockConfiguration: {
          BlockPublicAcls: true,
          BlockPublicPolicy: true,
          IgnorePublicAcls: true,
          RestrictPublicBuckets: true,
        },
      },
    });
  });

  test('does not depend on Neptune, so it can stay when Neptune goes', () => {
    expect(data.dependencies).toEqual([]);
  });
});

describe('stateful stack', () => {
  test('matches the template snapshot', () => {
    expect(snapshotOf(statefulTemplate)).toMatchSnapshot();
  });

  test('has one private, encrypted cluster that requires IAM auth', () => {
    statefulTemplate.resourceCountIs('AWS::Neptune::DBCluster', 1);
    statefulTemplate.hasResourceProperties('AWS::Neptune::DBCluster', {
      IamAuthEnabled: true,
      StorageEncrypted: true,
      DBSubnetGroupName: Match.anyValue(),
      VpcSecurityGroupIds: [Match.anyValue()],
    });
  });

  test('leaves no final snapshot when destroyed', () => {
    statefulTemplate.hasResource('AWS::Neptune::DBCluster', {
      DeletionPolicy: 'Delete',
      UpdateReplacePolicy: 'Delete',
    });
  });

  test('runs a single small instance by default', () => {
    statefulTemplate.resourceCountIs('AWS::Neptune::DBInstance', 1);
    statefulTemplate.hasResourceProperties('AWS::Neptune::DBInstance', {
      DBInstanceClass: 'db.t4g.medium',
    });
  });

  test('can run a bigger instance for benchmarks', () => {
    synthesize({ instanceClass: 'db.r8g.large' }).statefulTemplate.hasResourceProperties(
      'AWS::Neptune::DBInstance',
      { DBInstanceClass: 'db.r8g.large' },
    );
  });

  test('has two subnets and no route to the internet', () => {
    statefulTemplate.resourceCountIs('AWS::EC2::Subnet', 2);
    statefulTemplate.resourceCountIs('AWS::EC2::NatGateway', 0);
    statefulTemplate.resourceCountIs('AWS::EC2::InternetGateway', 0);
  });

  test('can bulk load from S3', () => {
    const [roleId] = Object.keys(
      statefulTemplate.findResources('AWS::IAM::Role', {
        Properties: {
          AssumeRolePolicyDocument: {
            Statement: [{ Principal: { Service: 'rds.amazonaws.com' } }],
          },
        },
      }),
    );
    statefulTemplate.hasResourceProperties('AWS::Neptune::DBCluster', {
      AssociatedRoles: [{ RoleArn: { 'Fn::GetAtt': [roleId, 'Arn'] } }],
    });
    statefulTemplate.hasResourceProperties('AWS::EC2::VPCEndpoint', { VpcEndpointType: 'Gateway' });
    statefulTemplate.hasResourceProperties('AWS::EC2::SecurityGroup', {
      SecurityGroupEgress: [Match.objectLike({ FromPort: 443, ToPort: 443, IpProtocol: 'tcp' })],
    });
  });

  test('does not depend on the stateless stack', () => {
    expect(stateful.dependencies).toEqual([data]);
    expect(stateless.dependencies).toContain(stateful);
  });
});

describe('stateless stack', () => {
  test('matches the template snapshot', () => {
    expect(snapshotOf(statelessTemplate)).toMatchSnapshot();
  });

  test('has two Lambdas, inside the VPC and pointed at Neptune', () => {
    statelessTemplate.resourceCountIs('AWS::Lambda::Function', 2);
    statelessTemplate.allResourcesProperties('AWS::Lambda::Function', {
      Runtime: 'nodejs24.x',
      Handler: 'index.handler',
      VpcConfig: { SubnetIds: [Match.anyValue(), Match.anyValue()] },
      Environment: { Variables: { NEPTUNE_ENDPOINT: Match.anyValue() } },
    });
  });

  // Individual routes such as /actors/{id} live in the Lambda: see src/api/router.test.ts
  test('sends / and every path below it to the Lambda, with IAM auth', () => {
    const [functionId] = Object.keys(
      statelessTemplate.findResources('AWS::Lambda::Function', {
        Properties: { Code: { ZipFile: Match.stringLikeRegexp('"api"') } },
      }),
    );
    const [proxyId] = Object.keys(
      statelessTemplate.findResources('AWS::ApiGateway::Resource', {
        Properties: { PathPart: '{proxy+}' },
      }),
    );

    statelessTemplate.resourceCountIs('AWS::ApiGateway::Method', 2);
    for (const ResourceId of [
      { 'Fn::GetAtt': [Match.anyValue(), 'RootResourceId'] },
      { Ref: proxyId },
    ]) {
      statelessTemplate.hasResourceProperties('AWS::ApiGateway::Method', {
        ResourceId,
        HttpMethod: 'ANY',
        AuthorizationType: 'AWS_IAM',
        Integration: {
          Type: 'AWS_PROXY',
          Uri: {
            'Fn::Join': ['', Match.arrayWith([{ 'Fn::GetAtt': [functionId, 'Arn'] }])],
          },
        },
      });
    }
  });

  test.each([
    [
      'API only run queries',
      [
        'neptune-db:DeleteDataViaQuery',
        'neptune-db:ReadDataViaQuery',
        'neptune-db:WriteDataViaQuery',
      ],
    ],
    ['loader only run loads', ['neptune-db:GetLoaderJobStatus', 'neptune-db:StartLoaderJob']],
  ])('lets the %s, and only on this cluster', (_, Action) => {
    statelessTemplate.hasResourceProperties('AWS::IAM::Policy', {
      PolicyDocument: {
        Statement: [
          {
            Effect: 'Allow',
            Action,
            Resource: {
              'Fn::Join': [
                '',
                Match.arrayWith([
                  { 'Fn::ImportValue': Match.stringLikeRegexp('ClusterResourceId') },
                ]),
              ],
            },
          },
        ],
      },
    });
  });

  test('opens only the Neptune port, and only to the Lambdas', () => {
    const [lambdaGroupId] = Object.keys(
      statelessTemplate.findResources('AWS::EC2::SecurityGroup'),
    );

    statelessTemplate.resourceCountIs('AWS::EC2::SecurityGroupIngress', 1);
    statelessTemplate.hasResourceProperties('AWS::EC2::SecurityGroupIngress', {
      FromPort: 8182,
      ToPort: 8182,
      SourceSecurityGroupId: { 'Fn::GetAtt': [lambdaGroupId, 'GroupId'] },
    });
  });
});
