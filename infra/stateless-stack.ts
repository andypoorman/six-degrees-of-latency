import { CfnOutput, Duration, RemovalPolicy, Stack, type StackProps } from 'aws-cdk-lib';
import * as apigateway from 'aws-cdk-lib/aws-apigateway';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as logs from 'aws-cdk-lib/aws-logs';
import type * as neptune from 'aws-cdk-lib/aws-neptune';
import type * as s3 from 'aws-cdk-lib/aws-s3';
import type { Construct } from 'constructs';

export interface StatelessStackProps extends StackProps {
  readonly vpc: ec2.IVpc;
  readonly clusterSecurityGroup: ec2.ISecurityGroup;
  readonly cluster: neptune.CfnDBCluster;
  readonly loadRole: iam.IRole;
  readonly dataBucket: s3.IBucket;
  readonly apiCode: lambda.Code;
  readonly loaderCode: lambda.Code;
}

/** The REST API and bulk loader: safe to destroy and redeploy without touching the graph. */
export class StatelessStack extends Stack {
  constructor(scope: Construct, id: string, props: StatelessStackProps) {
    super(scope, id, props);

    const { vpc, cluster, clusterSecurityGroup } = props;

    const securityGroup = new ec2.SecurityGroup(this, 'ApiSecurityGroup', {
      vpc,
      description: 'Lambdas that call Neptune',
    });

    // Declared here, not on the cluster's group, so the stateful stack never depends on this one
    new ec2.CfnSecurityGroupIngress(this, 'ApiToNeptune', {
      groupId: clusterSecurityGroup.securityGroupId,
      sourceSecurityGroupId: securityGroup.securityGroupId,
      ipProtocol: 'tcp',
      fromPort: 8182,
      toPort: 8182,
      description: 'Lambdas that call Neptune',
    });

    const createFunction = (
      name: string,
      code: lambda.Code,
      neptuneActions: string[],
      environment: Record<string, string> = {},
    ) => {
      const fn = new lambda.Function(this, `${name}Function`, {
        runtime: lambda.Runtime.NODEJS_24_X,
        architecture: lambda.Architecture.ARM_64,
        handler: 'index.handler',
        code,
        memorySize: 512,
        timeout: Duration.seconds(28), // API Gateway gives up at 29
        vpc,
        vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_ISOLATED },
        securityGroups: [securityGroup],
        environment: {
          NEPTUNE_ENDPOINT: `https://${cluster.attrEndpoint}:8182`,
          NODE_OPTIONS: '--enable-source-maps',
          ...environment,
        },
        logGroup: new logs.LogGroup(this, `${name}Logs`, {
          retention: logs.RetentionDays.ONE_WEEK,
          removalPolicy: RemovalPolicy.DESTROY,
        }),
      });
      fn.addToRolePolicy(
        new iam.PolicyStatement({
          actions: neptuneActions.map((action) => `neptune-db:${action}`),
          resources: [
            this.formatArn({
              service: 'neptune-db',
              resource: cluster.attrClusterResourceId,
              resourceName: '*',
            }),
          ],
        }),
      );
      return fn;
    };

    const api = createFunction('Api', props.apiCode, [
      'ReadDataViaQuery',
      'WriteDataViaQuery',
      'DeleteDataViaQuery',
    ]);

    // Routing happens in the Lambda; API Gateway handles auth and throttling
    new apigateway.LambdaRestApi(this, 'Api', {
      restApiName: 'six-degrees-graph',
      handler: api,
      proxy: true,
      defaultMethodOptions: { authorizationType: apigateway.AuthorizationType.IAM },
      deployOptions: { throttlingRateLimit: 50, throttlingBurstLimit: 100 },
    });

    // Invoked by `npm run data:load`, not through the API
    const loader = createFunction(
      'Loader',
      props.loaderCode,
      ['StartLoaderJob', 'GetLoaderJobStatus'],
      { DATA_BUCKET: props.dataBucket.bucketName, LOAD_ROLE_ARN: props.loadRole.roleArn },
    );
    new CfnOutput(this, 'LoaderFunctionName', { value: loader.functionName });
  }
}
