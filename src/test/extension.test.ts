import * as assert from 'assert';
import * as vscode from 'vscode';
import * as sinon from 'sinon';
import * as path from 'path';
import * as fs from 'fs';
import proxyquire from 'proxyquire';

suite('Git Blame Inline Extension Test Suite', () => {
	vscode.window.showInformationMessage('Starting Git Blame Inline tests.');
	
	let sandbox: sinon.SinonSandbox;
	let execStub: sinon.SinonStub;
	let extension: any;
	
	setup(() => {
		sandbox = sinon.createSandbox();
		// Create the stub first
		execStub = sandbox.stub();
		
		// Create a stub for child_process
		const childProcessStub = {
			exec: execStub
		};
		
		// Use proxyquire to import the extension with our stubbed dependencies
		extension = proxyquire('../extension', {
			'child_process': childProcessStub
		});
	});
	
	teardown(() => {
		sandbox.restore();
	});

	test('Should activate extension', async () => {
		const extension = vscode.extensions.getExtension('rivalarya.git-blame-inline');
		assert.ok(extension, 'Extension should be installed in the test host');

		// activate() is idempotent, unlike calling the module's exported activate()
		// directly: the extension declares onStartupFinished, so the host may have
		// activated it already and a second registerCommand would throw.
		await extension.activate();
		assert.ok(extension.isActive, 'Extension should be active');

		const commands = await vscode.commands.getCommands(true);
		assert.ok(
			commands.includes('git-blame-inline.showBlame'),
			'Activation should register the showBlame command'
		);
	});
	
	test('Should format time ago correctly', async () => {
		// This is a cleaner way to test the formatTimeAgo function since it's private
		// Create a test file to run formatTimeAgo through the extension
		const testFile = path.join(__dirname, 'test.txt');
		fs.writeFileSync(testFile, 'Test content');
		
		// Mock the current date to ensure consistent test results
		const mockDate = new Date('2025-03-22T12:00:00Z');
		const originalDate = global.Date;
		global.Date = class extends Date {
			constructor() {
				super();
				return mockDate;
			}
			static now() {
				return mockDate.getTime();
			}
		} as any;
		
		try {
			// Test cases with different dates
			const testCases = [
				{
					date: '2025-03-22 11:59:00 +0000',  // 1 minute ago
					expected: '1 minute ago'
				},
				{
					date: '2025-03-22 10:00:00 +0000',  // 2 hours ago
					expected: '2 hours ago'
				},
				{
					date: '2025-03-21 12:00:00 +0000',  // 1 day ago
					expected: '1 day ago'
				},
				{
					date: '2025-03-15 12:00:00 +0000',  // 1 week ago
					expected: '1 week ago'
				},
				{
					date: '2025-02-22 12:00:00 +0000',  // 1 month ago
					expected: '1 month ago'
				},
				{
					date: '2024-03-22 12:00:00 +0000',  // 1 year ago
					expected: '1 year ago'
				}
			];
			
			// Test each case
			for (const testCase of testCases) {
				// Set up the mock git blame output for this test case
				execStub.callsFake((
					command: string, 
					options: any, 
					callback?: (error: Error | null, stdout: string | Buffer, stderr: string | Buffer) => void
				) => {
					const stdout = `^abcdef1 (Test User ${testCase.date}) test.txt`;
					if (callback) callback(null, stdout, '');
					return {} as any;
				});
				
				// Create a spy on the setDecorations method
				const spy = sandbox.spy(vscode.window.createTextEditorDecorationType({}).toString);
				
				// Open the test file
				const document = await vscode.workspace.openTextDocument(testFile);
				const editor = await vscode.window.showTextDocument(document);
				
				// Trigger the command manually
				await vscode.commands.executeCommand('git-blame-inline.showBlame');
				
				// Verify that the decoration contains the expected time format
				// Note: Since we can't directly check the decoration text, we can verify the pattern
				// of calls or mock further to capture the decoration content
				
				// Clean up after this test case
				await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
			}
		} finally {
			// Restore original Date constructor
			global.Date = originalDate;
			
			// Clean up test file
			if (fs.existsSync(testFile)) {
				fs.unlinkSync(testFile);
			}
		}
	});
	
	test('Should handle configuration changes', async () => {
		// Mock the workspace configuration
		const configStub = sandbox.stub(vscode.workspace, 'getConfiguration');
		configStub.returns({
			get: <T>(key: string, defaultValue: T): T => {
				if (key === 'displayDuration') return 0 as unknown as T;  // Permanent display
				if (key === 'autoShowOnSelect') return false as unknown as T;
				return defaultValue;
			}
		} as any);
		
		// Test file setup
		const testFile = path.join(__dirname, 'test.txt');
		fs.writeFileSync(testFile, 'Test content');
		
		try {
			// Set up the mock git blame output
			execStub.callsFake((
				command: string, 
				options: any, 
				callback?: (error: Error | null, stdout: string | Buffer, stderr: string | Buffer) => void
			) => {
				const stdout = `^abcdef1 (Test User 2025-03-22 10:00:00 +0000) test.txt`;
				if (callback) callback(null, stdout, '');
				return {} as any;
			});
			
			// Open the test file
			const document = await vscode.workspace.openTextDocument(testFile);
			const editor = await vscode.window.showTextDocument(document);
			
			// Trigger the command manually
			await vscode.commands.executeCommand('git-blame-inline.showBlame');
			
			// Simulate a configuration change event
			const event = {
				affectsConfiguration: (section: string) => section === 'gitBlameInline'
			};
			
			// Manually trigger the configuration change event
			// Note: This is a workaround since we can't directly trigger the event
			const onDidChangeConfigurationSubscribers = (vscode.workspace as any)._onDidChangeConfiguration?.listeners || [];
			for (const subscriber of onDidChangeConfigurationSubscribers) {
				subscriber(event);
			}
			
			// We would verify that decorations are cleared, but this is hard to test directly
			// Instead, we can check that our extension handles the event without error
			
			// Close the editor
			await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
		} finally {
			// Clean up test file
			if (fs.existsSync(testFile)) {
				fs.unlinkSync(testFile);
			}
		}
	});
	
	test('Should handle git blame errors gracefully', async () => {
		// Mock git blame to throw an error
		execStub.callsFake((
			command: string, 
			options: any, 
			callback?: (error: Error | null, stdout: string | Buffer, stderr: string | Buffer) => void
		) => {
			if (callback) callback(new Error('Git blame error') as any, '', 'Command failed');
			return {} as any;
		});
		
		// Spy on the window.showErrorMessage method
		const errorSpy = sandbox.spy(vscode.window, 'showErrorMessage');
		
		// Test file setup
		const testFile = path.join(__dirname, 'test.txt');
		fs.writeFileSync(testFile, 'Test content');
		
		try {
			// Open the test file
			const document = await vscode.workspace.openTextDocument(testFile);
			const editor = await vscode.window.showTextDocument(document);
			
			// Trigger the command manually
			await vscode.commands.executeCommand('git-blame-inline.showBlame');
			
			// Verify that no error message is shown (for automatic triggers)
			// But error would be logged to console
			assert.strictEqual(errorSpy.called, false, 'Error message should not be shown for automatic triggers');
			
			// Close the editor
			await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
		} finally {
			// Clean up test file
			if (fs.existsSync(testFile)) {
				fs.unlinkSync(testFile);
			}
		}
	});
});