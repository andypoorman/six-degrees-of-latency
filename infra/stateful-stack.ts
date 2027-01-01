import { CfnOutput, RemovalPolicy, Stack, type StackProps } from 'aws-cdk-lib';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as neptune from 'aws-cdk-lib/aws-neptune';
import type * as s3 from 'aws-cdk-lib/aws-s3';
import type { Construct } from 'constructs';

export interface StatefulStackProps extends StackProps {
  /** Where bulk loads read graph files from */
  readonly dataBucket: s3.IBucket;
  /** Burstable by default to keep costs down. Use db.r8g.large for real benchmarks. */
  readonly instanceClass?: string;
}

/** The network and graph database: everything that holds data or bills by the hour. */
export class StatefulStack extends Stack {
  readonly vpc: ec2.Vpc;
  readonly clusterSecurityGroup: ec2.SecurityGroup;
  readonly cluster: neptune.CfnDBCluster;
  /** Neptune assumes this role to read graph files */
  readonly loadRole: iam.Role;

  constructor(scope: Construct, id: string, props: StatefulStackProps) {
    super(scope, id, props);

    // Nothing in here needs the internet, so skip the NAT gateway (about $33/month)
    this.vpc = new ec2.Vpc(this, 'Vpc', {
      maxAzs: 2, // Neptune subnet groups need at least two
      natGateways: 0,
      subnetConfiguration: [
        { name: 'isolated', subnetType: ec2.SubnetType.PRIVATE_ISOLATED, cidrMask: 24 },
      ],
    });

    this.clusterSecurityGroup = new ec2.SecurityGroup(this, 'ClusterSecurityGroup', {
      vpc: this.vpc,
      description: 'Neptune cluster',
      allowAllOutbound: false,
    });

    // Bulk loads read from S3 through this free endpoint. There is no other way out of the VPC.
    this.vpc.addGatewayEndpoint('S3', { service: ec2.GatewayVpcEndpointAwsService.S3 });
    this.clusterSecurityGroup.addEgressRule(
      ec2.Peer.anyIpv4(),
      ec2.Port.tcp(443),
      'S3 bulk loads',
    );

    this.loadRole = new iam.Role(this, 'LoadRole', {
      assumedBy: new iam.ServicePrincipal('rds.amazonaws.com'), // Neptune uses the RDS principal
      description: 'Lets Neptune bulk load graph files from S3',
    });
    props.dataBucket.grantRead(this.loadRole);

    const subnetGroup = new neptune.CfnDBSubnetGroup(this, 'SubnetGroup', {
      dbSubnetGroupDescription: 'Isolated subnets for Neptune',
      subnetIds: this.vpc.isolatedSubnets.map((subnet) => subnet.subnetId),
    });

    this.cluster = new neptune.CfnDBCluster(this, 'Cluster', {
      dbSubnetGroupName: subnetGroup.ref,
      vpcSecurityGroupIds: [this.clusterSecurityGroup.securityGroupId],
      iamAuthEnabled: true,
      storageEncrypted: true,
      backupRetentionPeriod: 1,
      copyTagsToSnapshot: true,
      associatedRoles: [{ roleArn: this.loadRole.roleArn }],
    });
    // The graph can be rebuilt from IMDb data, so destroying the stack keeps no final snapshot
    this.cluster.applyRemovalPolicy(RemovalPolicy.DESTROY);

    new neptune.CfnDBInstance(this, 'Writer', {
      dbClusterIdentifier: this.cluster.ref,
      dbInstanceClass: props.instanceClass ?? 'db.t4g.medium',
    });

    new CfnOutput(this, 'ClusterEndpoint', { value: this.cluster.attrEndpoint });
  }
}
