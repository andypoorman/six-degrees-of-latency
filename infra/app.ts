import { App } from 'aws-cdk-lib';
import { Code } from 'aws-cdk-lib/aws-lambda';
import { DataStack } from './data-stack.ts';
import { StatefulStack } from './stateful-stack.ts';
import { StatelessStack } from './stateless-stack.ts';

const app = new App();

const env = {
  account: process.env.CDK_DEFAULT_ACCOUNT,
  region: process.env.CDK_DEFAULT_REGION,
};

const data = new DataStack(app, 'SixDegreesData', { env });

const stateful = new StatefulStack(app, 'SixDegreesStateful', {
  env,
  dataBucket: data.bucket,
  instanceClass: app.node.tryGetContext('instanceClass'),
});

new StatelessStack(app, 'SixDegreesStateless', {
  env,
  vpc: stateful.vpc,
  clusterSecurityGroup: stateful.clusterSecurityGroup,
  cluster: stateful.cluster,
  loadRole: stateful.loadRole,
  dataBucket: data.bucket,
  // Built by the "build" command in cdk.json
  apiCode: Code.fromAsset('dist/api'),
  loaderCode: Code.fromAsset('dist/loader'),
});
